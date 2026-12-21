const $=id=>document.getElementById(id),val=id=>+$(id).value,hide=(id,b)=>$(id).hidden=b
const local=document.documentElement.hasAttribute('data-local'),token=()=>Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
let id=token(),code='',joining,game,peer,conn,rev=-1,n=0,state,noticeTimer,query=new URLSearchParams(location.search),custom=JSON.parse(localStorage.getItem('packs')||'{}'),selected=new Set(['Classic'])
$('network').textContent=local?'Local Wi-Fi':'Online • PeerJS'
function say(t){$('notice').textContent=t;hide('notice',false);clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>hide('notice',true),4500)}
function words(){return [...new Set([...selected].flatMap(k=>decks[k]||custom[k]))]}
function packs(){
 let box=$('packsList');box.replaceChildren()
 for(let [k,v] of Object.entries({...decks,...custom})){
 let l=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=selected.has(k);check.onchange=()=>{check.checked?selected.add(k):selected.delete(k);packs()}
 l.append(check,' '+k+' · '+v.length);box.append(l)
 if(custom[k])l.append(btn('Remove',()=>{delete custom[k];selected.delete(k);localStorage.setItem('packs',JSON.stringify(custom));packs()}))
 }
 $('packs').textContent='Word packs · '+words().length.toLocaleString()+' selected'
}
$('file').onchange=async e=>{
 let f=e.target.files[0];if(!f)return
 try{if(f.size>800000)throw Error('Use a smaller file')
 let list=[...new Set((await f.text()).split(/[,\r\n]/).map(x=>x.trim()).filter(x=>x.length&&x.length<=80))]
 if(!list.length)throw Error('No valid words')
 let k='Pack · '+f.name;let updated={...custom,[k]:list};localStorage.setItem('packs',JSON.stringify(updated));custom=updated;selected.add(k);packs()
 }catch(e){say(e.message)}e.target.value=''
}
function teams(t){
 hide('which',!t);$('team').replaceChildren()
 for(let i=1;i<=t;i++)$('team').add(new Option('Team '+i,i))
}
function mode(j){
 joining=j;hide('creating',j);hide('joining',!j);$('create').className=j?'':'selected';$('join').className=j?'selected':''
 $('submit').textContent=j?'Join room →':'Create room →';hide('teamCount',!val('type'));teams(j?8:val('type')&&val('teams'))
 if(j){$('which').firstChild.textContent='Team (ignored for individual games)';if(query.has('t'))teams(Math.min(8,+query.get('t')))}
 else $('which').firstChild.textContent='Your team'
}
$('type').onchange=$('teams').onchange=()=>mode(false)
$('create').onclick=()=>mode(false);$('join').onclick=()=>mode(true)
$('pin').value=query.get('room')||'';mode(!!$('pin').value);packs()
function deadline(p){return Promise.race([p,new Promise((_,bad)=>setTimeout(()=>bad(Error('Connection timed out. Check the code and host.')),10000))])}
let pending,seq=0
async function link(host){
 if(!window.Peer)await deadline(new Promise((ok,bad)=>{
 let s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';s.onload=ok;s.onerror=()=>bad(Error('PeerJS unavailable. Check internet or run the local server.'));document.head.append(s)
 }))
 peer?.destroy()
 let key='doodledash-v1-'+code
 peer=host?new Peer(key):new Peer()
 if(host)peer.on('connection',c=>c.on('data',q=>{
 if(q.id===id)return
 c.send({...respond(q),seq:q.seq})
 }))
 await deadline(new Promise((ok,bad)=>{peer.once('open',ok);peer.on('error',e=>{bad(e);say(e.message)})}))
 if(!host){
 conn=peer.connect(key,{reliable:true,serialization:'json'})
 conn.on('data',v=>{if(v.seq===seq)pending?.(v)})
 await deadline(new Promise((ok,bad)=>{conn.once('open',ok);conn.on('error',bad)}))
 }
}
function respond({id,m,r,n}){try{if(m.a!=='poll')game.act(id,m);return game.view(id,r,n)}catch(e){return {error:e.message}}}
async function request(m){
 let q={code,id,m,r:rev,n,seq:++seq}
 if(local){
 let res=await fetch('play',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(q),signal:AbortSignal.timeout(8000)})
 return res.json()
 }
 if(game)return respond(q)
 if(!conn?.open)await link(false)
 return deadline(new Promise(ok=>{pending=ok;conn.send(q)}))
}
$('setup').onsubmit=async e=>{
 e.preventDefault();$('submit').disabled=true
 try{
 code=joining?$('pin').value.trim().toUpperCase():Array.from(crypto.getRandomValues(new Uint8Array(5)),v=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[v%32]).join('')
 if(!/^[A-Z0-9]{5}$/.test(code))throw Error('Enter a five-character room code')
 let m={a:'join',name:$('nickname').value.trim(),team:val('team')}
 if(!m.name)throw Error('Enter your name')
 game=null
 if(!joining){
 Object.assign(m,{cap:val('cap'),teams:val('type')&&val('teams'),goal:val('goal'),time:val('time'),award:val('award'),open:$('open').checked,words:words()})
 if(!m.words.length||m.teams>m.cap)throw Error('Check team count and word packs')
 if(local)m.a='create';else game=new Room(id,m)
 }
 let session='dd-'+code
 if(joining)id=sessionStorage.getItem(session)||token()
 if(!local)await link(!joining)
 let v=await request(m)
 if(v.error)throw Error(v.error)
 sessionStorage.setItem(session,id)
 $('code').textContent=code;hide('home',true);hide('room',false);render(v);pump()
 }catch(e){say(e.message);peer?.destroy()}finally{$('submit').disabled=false}
}
$('leave').onclick=()=>{if(confirm('Leave this game? Online rooms close if the host leaves.'))location.assign(location.pathname)}
$('share').onclick=async()=>{
 let url=location.origin+location.pathname+'?room='+code+'&t='+state.teams
 try{await navigator.clipboard.writeText(url);say('Invite copied')}catch{prompt('Share this link with players',url)}
}
let queue=[],busy=false,timer
function send(a,data={}){queue.push({a,...data});pump()}
async function pump(){
 if(busy)return
 clearTimeout(timer);busy=true;let delay=110
 try{
 let m=queue.shift()||{a:'poll'},v=await request(m)
 if(v.error)say(v.error);else if(!v.me){say('Removed from room');return}else render(v)
 if(queue.length)delay=0
 }catch(e){say('Disconnected • retrying…');delay=1500}
 busy=false;timer=setTimeout(pump,delay)
}
function btn(label,fn,style=''){let b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;b.className=style;return b}
function esc(s){return String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')}
let last='',canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),colors=['#212038','#fa514a','#ff9f13','#f5d324','#14ac79','#2473ef','#9a52ef','#ffffff'],color=0,width=6,down=null
function paint([key,c,w,x,y,u,v]){
 ctx.beginPath();ctx.strokeStyle=colors[c];ctx.lineWidth=w;ctx.lineCap='round';ctx.moveTo(x,y);ctx.lineTo(u===x&&v===y?u+.01:u,v);ctx.stroke()
}
function mark(e){
 if(!down||e.pointerId!==down.id)return
 let b=canvas.getBoundingClientRect(),x=Math.round((e.clientX-b.left)*1000/b.width),y=Math.round((e.clientY-b.top)*680/b.height)
 let l=[down.key,color,color===7?36:width,down.x??x,down.y??y,x,y];down.x=x;down.y=y
 let prev=queue.at(-1);if(prev?.a==='ink'&&prev.batch.length<180)prev.batch.push(l);else send('ink',{batch:[l]})
 paint(l)
}
canvas.onpointerdown=e=>{if(!canDraw()||down)return;canvas.setPointerCapture(e.pointerId);down={id:e.pointerId,key:Math.random()};mark(e)}
canvas.onpointermove=mark;canvas.onlostpointercapture=()=>down=null
function canDraw(){return state?.mode==='draw'&&(state.me===state.artist||state.open)}
function tools(){
 let t=$('tools');t.replaceChildren()
 if(canDraw()){
 colors.forEach((c,i)=>{let b=btn(i===7?'Eraser':'',()=>{color=i;tools()},(i===7?'':'dot ')+(color===i?'chosen':''));b.style.background=c;b.setAttribute('aria-label',['Black','Red','Orange','Yellow','Green','Blue','Purple','Eraser'][i]);t.append(b)})
 t.append(btn('Pen '+width,()=>{width=width===6?14:width===14?3:6;tools()}),btn('Undo',()=>send('undo')))
 }
 if(state.mode==='draw'&&(canDraw()||state.host))t.append(btn('Clear',()=>send('clear')))
}
$('guess').onsubmit=e=>{e.preventDefault();send('guess',{text:$('answer').value});$('answer').value=''}
function render(v){
 state=v
 if(rev!==v.rev||n!==v.offset){ctx.clearRect(0,0,1000,680);rev=v.rev;n=0}
 v.lines.forEach(paint);n+=v.lines.length
 let {mode,host,me,artist,players,goal,points,teams}=v,drawer=me===artist,lobby=mode==='lobby',draw=mode==='draw',won=mode==='won'
 let key=JSON.stringify({...v,remaining:0,lines:[],offset:0,rev:0})
 if(key!==last){
 last=key
 let h=$('headline'),a=$('actions'),p=$('players');a.replaceChildren();p.replaceChildren()
 hide('board',lobby||mode==='ready');hide('guess',!draw||drawer)
 if(!draw){down=null;$('answer').value=''}
 canvas.style.touchAction=canDraw()?'none':'auto';tools()
 h.innerHTML=lobby?'<h2>Room lobby · '+players.length+'/'+v.cap+'</h2><p>'+v.count+' cards · '+v.time+'s · +'+v.award+' per guess · First to '+goal+'</p>':draw?'<strong id="clock"></strong><h2>'+(drawer?'Draw <b>'+esc(v.word)+'</b>':esc(artist)+' is drawing')+'</h2>':mode==='ready'?'<h2>'+(drawer?'Your turn to draw!':esc(artist)+' draws next')+'</h2>':'<h2>'+esc(v.result)+'</h2><p>The word was <b>'+esc(v.word)+'</b></p>'
 for(let x of players){
 let s=document.createElement('span');s.textContent=x.name+(x.name===me?' (you)':'')+(teams?' · '+x.side:'')+(lobby?'':' · '+points[x.side]+'/'+goal)
 if(lobby&&host&&x.name!==me)s.append(btn('×',()=>send('remove',{name:x.name})))
 p.append(s)
 }
 function action(t,k,style='primary'){a.append(btn(t,()=>send(k),style))}
 if(lobby){
 if(host)action('Start game →','start');else a.append('Waiting for the host…')
 if(teams)a.append('Anyone except the drawer can guess for their team.')
 }else if(mode==='ready'){
 if(drawer)action('Reveal word & start timer','go')
 if(host)action('Skip player','next','')
 }else if(draw){
 if(drawer||host){
 action('Pass','pass','')
 let select=document.createElement('select');select.add(new Option('Award points…',''))
 for(let side of Object.keys(points))select.add(new Option(side,side))
 select.onchange=()=>{if(select.value)send('score',{side:select.value})};a.append(select)
 }
 }else if(!won&&(drawer||host))action('Next turn →','next')
 if(!lobby&&host)a.append(btn(won?'Play again':'Reset game',()=>{if(won||confirm('Return to lobby and reset scores?'))send('reset')}))
 $('log').innerHTML=v.log.map(x=>'<p>'+esc(x)+'</p>').join('')
 }
 if(draw)$('clock').textContent=v.remaining+'s'
}
