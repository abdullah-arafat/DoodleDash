globalThis.Room=class{
 constructor(host,o){
 this.roundId=0;this.host=host;this.players=[];this.mode='lobby';this.turn=-1;this.rev=0;this.lines=[];this.log=[];this.points={};this.used=[]
 this.cap=clamp(o.cap,2,30);this.teams=clamp(o.teams,0,8);this.goal=clamp(o.goal,1,999);this.time=clamp(o.time,10,600);this.award=clamp(o.award,1,50);this.open=!!o.open
 this.deck=[...new Set(o.words.filter(w=>typeof w==='string'&&w.trim()&&w.length<=80))];if(!this.deck.length)throw Error('Select a deck')
 }
 clear(){this.lines=[];this.rev++}
 get artist(){return this.players[this.turn]}
 tick(){if(this.mode==='draw'&&Date.now()>=this.end)this.finish("Time’s up")}
 next(){
 this.roundId++
 this.clear();this.log=[];this.turn=(this.turn+1)%this.players.length;this.mode='ready';this.word='';this.result=''
 }
 finish(msg,p){
 this.mode='break';this.result=msg
 if(p){this.points[p.side]+=this.award;if(this.points[p.side]>=this.goal){this.mode='won';this.result=p.side+' wins!'}}
 }
 act(id,m){
 this.tick()
 let p=this.players.find(a=>a.id===id),h=id===this.host
 if(!p){
 if(m.a!=='join')throw Error('Join again')
 if(this.mode!=='lobby'||this.players.length>=this.cap)throw Error('Game started or full')
 let name=String(m.name||'').trim().slice(0,20)
 if(!name||this.players.some(x=>norm(x.name)===norm(name))||name in this.points)throw Error('Choose another name')
 let side=this.teams?'Team '+clamp(m.team,1,this.teams):name
 this.players.push({id,name,side});this.points[side]=0;return
 }
 if(h&&m.a==='reset'){this.mode='lobby';this.turn=-1;this.clear();this.word='';this.log=[];for(let k in this.points)this.points[k]=0;return}
 if(this.mode==='lobby'){
 if(h&&m.a==='remove'&&m.name!==p.name){this.players=this.players.filter(x=>x.name!==m.name);for(let k in this.points)if(!this.players.some(x=>x.side===k))delete this.points[k]}
 if(h&&m.a==='start'){
 if(this.teams?Object.keys(this.points).length!==this.teams:this.players.length<2)throw Error('Add players to every side first')
 this.next()
 }return
 }
 if(this.mode==='won')return
 let artist=p===this.artist
 if((h||artist)&&m.a==='next'){this.next();return}
 if(this.mode==='ready'&&artist&&m.a==='go'){
 if(!this.used.length)this.used=this.deck.slice()
 let i=Math.floor(Math.random()*this.used.length)
 this.word=this.used.splice(i,1)[0];this.end=Date.now()+this.time*1000;this.mode='draw';return
 }
 if(this.mode!=='draw')return
 if(m.a==='pass'&&(artist||h))this.finish('Passed')
 if(m.a==='guess'&&!artist){
 let g=String(m.text||'').trim().slice(0,80);if(!g)return
 if(norm(g)===norm(this.word))this.finish(p.name+' got it!',p)
 else this.log=[p.name+' · '+g,...this.log].slice(0,5)
 }
 if(m.a==='score'&&(h||artist)){
 let winner=this.players.find(x=>x.side===m.side)
 if(winner)this.finish(winner.side+' +'+this.award,winner)
 }
 if(m.a==='clear'&&(h||artist||this.open))this.clear()
 if(artist||this.open){
 if(m.a==='undo'){let last=this.lines.at(-1);if(last){while(this.lines.at(-1)?.[0]===last[0])this.lines.pop();this.rev++}}
 if(m.a==='ink'&&Array.isArray(m.batch)&&this.lines.length<30000)for(let l of m.batch.slice(0,200)){
 if(Array.isArray(l)&&l.length===7&&l.every(Number.isFinite)&&l[1]>=0&&l[1]<=7&&l[2]>=1&&l[2]<=60)this.lines.push(l)
 }
 }
 }
 view(id,r,n){
 this.tick()
 let me=this.players.find(x=>x.id===id),active=this.mode==='draw',same=this.rev===r&&n>=0&&n<=this.lines.length
 return {roundId:this.roundId,mode:this.mode,teams:this.teams,cap:this.cap,time:this.time,goal:this.goal,award:this.award,open:this.open,count:this.deck.length,players:this.players.map(({name,side})=>({name,side})),me:me?.name,host:id===this.host,artist:this.artist?.name,points:this.points,word:me&&(!active||me===this.artist)?this.word:'',remaining:active?Math.ceil((this.end-Date.now())/1000):0,log:this.log,result:this.result,rev:this.rev,offset:same?n:0,lines:me?this.lines.slice(same?n:0):[]}
 }
}
function norm(x){return x.toLowerCase().replace(/[\s'’.-]/g,'')}
function clamp(x,min,max){return Math.max(min,Math.min(max,Math.round(Number(x)||0)))}
