const $=id=>document.getElementById(id),val=id=>+$(id).value,hide=(id,b)=>$(id).hidden=b
const local=document.documentElement.hasAttribute('data-local'),token=()=>Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
let id=token(),code='',joining,game,rev=-1,n=0,state,noticeTimer,query=new URLSearchParams(location.search),custom=JSON.parse(localStorage.getItem('packs')||'{}'),selected=new Set(['Classic'])
$('network').textContent=local?'Local Wi-Fi':'Online • Firebase'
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
$('pin').value=(query.get('room')||'').toUpperCase();mode(!!$('pin').value);packs()
if(/^[A-Z0-9]{5}$/.test($('pin').value)){
 $('submit').textContent='Join '+$('pin').value+' →'
 $('pin').oninput=()=>{$('submit').textContent='Join room →'}
}
let api,db,uid,root,stops=[],connected=true,onlineReady=false,boardData,guestView,hostRev=-1,hostN=0
const sent=new Map(),tickets=new Map()
function deadline(p,msg){
 let timeout
 return Promise.race([p,new Promise((_,fail)=>{timeout=setTimeout(()=>fail(Error(msg)),20000)})]).finally(()=>clearTimeout(timeout))
}
function at(path){return api.ref(db,root+'/'+path)}
function report(e){
 let msg=e?.message||String(e)
 if(/auth\/(operation-not-allowed|configuration-not-found)/.test(msg))msg='Enable Firebase Authentication → Anonymous sign-in.'
 if(/failed to fetch dynamically imported module|importing a module script failed/i.test(msg))msg='Unable to load Firebase from Google. Check your connection or content blocker.'
 if(!state&&$('setupError'))$('setupError').textContent=msg
 say(/permission.denied/i.test(msg)?'Database access denied. Check the rules and room code.':msg)
}
async function initFirebase(){
 if(uid)return
 const cfg=typeof firebaseConfig==='undefined'?null:firebaseConfig
 if(!cfg?.databaseURL||!cfg.apiKey||!cfg.projectId)throw Error('Set databaseURL, apiKey and projectId in firebase-config.js first.')
 const base='https://www.gstatic.com/firebasejs/13.5.1/firebase-'
 const [app,auth,rt]=await Promise.all(['app','auth','database'].map(k=>import(base+k+'.js')))
 const instance=app.getApps().length?app.getApp():app.initializeApp(cfg)
 const account=auth.getAuth(instance)
 await auth.setPersistence(account,auth.browserSessionPersistence)
 await account.authStateReady()
 const user=account.currentUser||(await auth.signInAnonymously(account)).user
 db=rt.getDatabase(instance);api=rt;uid=user.uid
}
function closeLinks(){
 stops.splice(0).forEach(stop=>stop())
 onlineReady=false;guestView=null;boardData=null
}
function flush(){
 if(!onlineReady||!game)return
 game.tick()
 const patch={}
 if(hostRev!==game.rev){
 hostRev=game.rev;hostN=0
 patch.board={rev:hostRev,parts:{}}
 }
 if(game.lines.length>hostN){
 const key='p'+String(hostN).padStart(6,'0')
 const chunk=JSON.stringify(game.lines.slice(hostN))
 if(patch.board)patch.board.parts[key]=chunk
 else patch['board/parts/'+key]=chunk
 hostN=game.lines.length
 }
 for(const p of game.players){
 if(p.id===id)continue
 const v=game.view(p.id,hostRev,hostN)
 v.offset=0;v.ticket=tickets.get(p.id)
 const data=JSON.stringify(v)
 if(sent.get(p.id)!==data){
 patch['views/'+p.id]=data
 if(!sent.has(p.id))patch['members/'+p.id]=true
 sent.set(p.id,data)
 }
 }
 for(const key of sent.keys())if(!game.players.some(p=>p.id===key)){
 patch['views/'+key]=JSON.stringify({error:'Removed from room'})
 patch['members/'+key]=null;sent.delete(key)
 }
 if(Object.keys(patch).length)api.update(api.ref(db,root),patch).catch(e=>{hostRev=-1;sent.clear();report(e)})
}
function receive(snap){
 const {uid:from,body}=snap.val()||{}
 if(!from||from===id)return
 let ticket
 try{
 const cmd=JSON.parse(body)
 if(cmd.a==='join'){
 ticket=String(cmd.ticket||'').slice(0,100)
 tickets.set(from,ticket)
 if(from===uid)throw Error('Join from another device or a private tab.')
 }
 if(!game.players.some(p=>p.id===from)&&cmd.a!=='join')return
 if(cmd.a==='join')sent.delete(from)
 else if(cmd.turn!==game.roundId)return
 game.act(from,cmd)
 flush()
 }catch(e){
 api.set(at('views/'+from),JSON.stringify({error:e.message,ticket})).catch(report)
 }finally{api.remove(snap.ref).catch(report)}
}
let partsSeen=0
function drawGuest(){
 if(!guestView||!onlineReady)return
 if(guestView.error){report(guestView.error);return}
 const v={...guestView,lines:[],offset:0}
 if(v.rev===rev)v.offset=n
 else partsSeen=0
 if(boardData?.rev===v.rev){
 const parts=boardData.parts||{},keys=Object.keys(parts).sort()
 for(;partsSeen<keys.length;partsSeen++)for(const l of JSON.parse(parts[keys[partsSeen]]))v.lines.push(l)
 }
 render(v)
}
async function connectRoom(m){
 await deadline(initFirebase(),'Firebase sign-in timed out. Check your network and Anonymous sign-in.')
 root='rooms/'+code
 stops.push(api.onValue(api.ref(db,'.info/connected'),s=>{
 connected=!!s.val()
 $('network').textContent=connected?'Online • Firebase':'Reconnecting…'
 }))
 if(game){
 game.act(id,m)
 await deadline(api.set(api.ref(db,root),{host:uid,expires:Date.now()+21600000,board:{rev:game.rev}}),'Room creation timed out. Check your database URL.')
 onlineReady=true;hostRev=-1;hostN=0;sent.clear()
 stops.push(api.onChildAdded(at('inbox'),receive,report))
 flush()
 return game.view(id,-1,0)
 }
 const exists=await deadline(api.get(at('expires')),'Room lookup timed out. Check your internet connection.')
 if(!exists.exists()||exists.val()<Date.now())throw Error('Room missing or expired. Ask for a fresh QR code.')
 const ticket=token()
 partsSeen=0
 const first=new Promise((resolve,reject)=>{
 stops.push(api.onValue(at('views/'+uid),snap=>{
 const raw=snap.val()
 if(!raw){if(onlineReady){$('network').textContent='Room closed';say('Room closed. Leave and join a new game.')}return}
 const v=JSON.parse(raw)
 if(!onlineReady&&v.ticket!==ticket)return
 if(v.error){if(!onlineReady)reject(Error(v.error));else report(v.error);return}
 guestView=v
 if(!onlineReady)resolve(v)
 else drawGuest()
 },e=>{if(!onlineReady)reject(e);else report(e)}))
 post({...m,ticket}).catch(reject)
 })
 await deadline(first,'Host did not reply. Ask them to reopen the lobby and keep it visible.')
 onlineReady=true
 stops.push(api.onValue(at('board'),s=>{boardData=s.val();drawGuest()},report))
 return {...guestView,lines:[],offset:0}
}
function post(m){return api.push(at('inbox'),{uid,body:JSON.stringify(m)})}
async function request(m){
 if(local){
 let res=await fetch('play',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,id,m,r:rev,n}),signal:AbortSignal.timeout(8000)})
 return res.json()
 }
 if(m.a==='join')return connectRoom(m)
 if(game){
 if(m.a!=='poll')game.act(id,m)
 const v=game.view(id,rev,n);flush();return v
 }
 if(m.a!=='poll'){
 if(!connected)throw Error('Reconnecting. Wait for Online before playing.')
 await post({...m,turn:guestView?.roundId})
 }
 return null
}
$('setup').onsubmit=async e=>{
 e.preventDefault();$('submit').disabled=true;if($('setupError'))$('setupError').textContent=''
 try{
 code=joining?$('pin').value.trim().toUpperCase():Array.from(crypto.getRandomValues(new Uint8Array(5)),v=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[v%32]).join('')
 if(!/^[A-Z0-9]{5}$/.test(code))throw Error('Enter a five-character room code')
 let m={a:'join',name:$('nickname').value.trim(),team:val('team')}
 if(!m.name)throw Error('Enter your name')
 game=null
 if(!joining){
 id=token()
 Object.assign(m,{cap:val('cap'),teams:val('type')&&val('teams'),goal:val('goal'),time:val('time'),award:val('award'),open:$('open').checked,words:words()})
 if(!m.words.length||m.teams>m.cap)throw Error('Check team count and word packs')
 if(local)m.a='create';else game=new Room(id,m)
 }
 let session='dd-'+code
 if(joining)id=sessionStorage.getItem(session)||token()
 if(!local){closeLinks();$('submit').textContent='Connecting…'}
 let v=await request(m)
 if(v.error)throw Error(v.error)
 sessionStorage.setItem(session,id)
 $('code').textContent=code;hide('home',true);hide('room',false);render(v);globalThis.scrollTo?.(0,0);pump()
 }catch(e){closeLinks();report(e)}finally{$('submit').disabled=false;$('submit').textContent=joining?'Join room →':'Create room →'}
}
$('leave').onclick=async()=>{
 if(!confirm('Leave this game? Online rooms close if the host leaves.'))return
 closeLinks()
 if(!local&&game&&connected)await Promise.race([api.remove(api.ref(db,root)).catch(report),new Promise(ok=>setTimeout(ok,1500))])
 location.assign(location.pathname)
}
function inviteURL(){return location.origin+location.pathname+'?room='+code+'&t='+state.teams}
function makeQR(url){
 const qr=new InviteQR(0,0)
 qr.addData(url);qr.make()
 const size=qr.getModuleCount(),edge=size+8
 let path=''
 for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(qr.isDark(y,x))path+='M'+(x+4)+' '+(y+4)+'h1v1h-1z'
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+edge*8+'" height="'+edge*8+'" viewBox="0 0 '+edge+' '+edge+'" shape-rendering="crispEdges" style="display:block;width:100%;height:auto" role="img" aria-label="Scan to join"><rect width="100%" height="100%" fill="white"/><path fill="black" d="'+path+'"/></svg>'
}
let lastInvite=''
function drawInvite(big){
 const box=$('scanImage'),note=$('scanNote')
 $('scanLabel').textContent='Scan to join · '+code
 box.style.maxWidth=big?'410px':'220px'
 $('showCode').textContent=big?'Smaller QR':'Show QR · Enlarge'
 try{
 if(['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('Use the server’s Wi-Fi address to create a mobile invite.')
 box.innerHTML=makeQR(inviteURL())
 note.textContent='Scan with your camera, then enter your name.'
 }catch(e){
 box.replaceChildren()
 note.textContent='QR unavailable. '+(e.message||String(e))+' Use Copy invite above.'
 $('showCode').textContent='Retry QR'
 }
}
$('showCode').onclick=()=>drawInvite($('scanImage').style.maxWidth!=='410px')
function showInvite(show){
 $('inviteBox').hidden=!show
 if(!show){lastInvite='';return}
 if(lastInvite!==inviteURL()){
 lastInvite=inviteURL()
 drawInvite(false)
 }
}
$('share').onclick=async()=>{
 let url=inviteURL()
 try{await navigator.clipboard.writeText(url);say('Invite copied')}catch{prompt('Share this link with players',url)}
}
let queue=[],busy=false,timer
function send(a,data={}){queue.push({a,...data});if(a==='ink'&&!busy){clearTimeout(timer);timer=setTimeout(pump,40)}else pump()}
async function pump(){
 if(busy)return
 clearTimeout(timer);busy=true;let delay=110
 try{
 let m=queue.shift()||{a:'poll'},v=await request(m)
 if(v?.error)say(v.error);else if(v&&!v.me){say('Removed from room');return}else if(v)render(v)
 if(queue.length)delay=0
 }catch(e){report(e);delay=1500}
 busy=false;if(local||game||queue.length)timer=setTimeout(pump,delay)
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
 showInvite(lobby)
 $('share').hidden=!lobby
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
/* QRCode for JavaScript, Copyright (c) 2009 Kazuhiko Arase.
Bundled for use in Doodle Dash from qrcode-terminal/vendor/QRCode.
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE. */
const InviteQR=(()=>{
const modules={'./QR8bitByte':function(module,require){
var QRMode = require('./QRMode');

function QR8bitByte(data) {
	this.mode = QRMode.MODE_8BIT_BYTE;
	this.data = data;
}

QR8bitByte.prototype = {

	getLength : function() {
		return this.data.length;
	},
	
	write : function(buffer) {
		for (var i = 0; i < this.data.length; i++) {
			// not JIS ...
			buffer.put(this.data.charCodeAt(i), 8);
		}
	}
};

module.exports = QR8bitByte;

},
'./QRBitBuffer':function(module,require){
function QRBitBuffer() {
	this.buffer = [];
	this.length = 0;
}

QRBitBuffer.prototype = {

	get : function(index) {
		var bufIndex = Math.floor(index / 8);
		return ( (this.buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
	},
	
	put : function(num, length) {
		for (var i = 0; i < length; i++) {
			this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
		}
	},
	
	getLengthInBits : function() {
		return this.length;
	},
	
	putBit : function(bit) {
	
		var bufIndex = Math.floor(this.length / 8);
		if (this.buffer.length <= bufIndex) {
			this.buffer.push(0);
		}
	
		if (bit) {
			this.buffer[bufIndex] |= (0x80 >>> (this.length % 8) );
		}
	
		this.length++;
	}
};

module.exports = QRBitBuffer;

},
'./QRErrorCorrectLevel':function(module,require){
module.exports = {
	L : 1,
	M : 0,
	Q : 3,
	H : 2
};


},
'./QRMaskPattern':function(module,require){
module.exports = {
	PATTERN000 : 0,
	PATTERN001 : 1,
	PATTERN010 : 2,
	PATTERN011 : 3,
	PATTERN100 : 4,
	PATTERN101 : 5,
	PATTERN110 : 6,
	PATTERN111 : 7
};

},
'./QRMath':function(module,require){
var QRMath = {

	glog : function(n) {
	
		if (n < 1) {
			throw new Error("glog(" + n + ")");
		}
		
		return QRMath.LOG_TABLE[n];
	},
	
	gexp : function(n) {
	
		while (n < 0) {
			n += 255;
		}
	
		while (n >= 256) {
			n -= 255;
		}
	
		return QRMath.EXP_TABLE[n];
	},
	
	EXP_TABLE : new Array(256),
	
	LOG_TABLE : new Array(256)

};
	
for (var i = 0; i < 8; i++) {
	QRMath.EXP_TABLE[i] = 1 << i;
}
for (var i = 8; i < 256; i++) {
	QRMath.EXP_TABLE[i] = QRMath.EXP_TABLE[i - 4]
		^ QRMath.EXP_TABLE[i - 5]
		^ QRMath.EXP_TABLE[i - 6]
		^ QRMath.EXP_TABLE[i - 8];
}
for (var i = 0; i < 255; i++) {
	QRMath.LOG_TABLE[QRMath.EXP_TABLE[i] ] = i;
}

module.exports = QRMath;

},
'./QRMode':function(module,require){
module.exports = {
    MODE_NUMBER :       1 << 0,
    MODE_ALPHA_NUM :    1 << 1,
    MODE_8BIT_BYTE :    1 << 2,
    MODE_KANJI :        1 << 3
};

},
'./QRPolynomial':function(module,require){
var QRMath = require('./QRMath');

function QRPolynomial(num, shift) {
	if (num.length === undefined) {
		throw new Error(num.length + "/" + shift);
	}

	var offset = 0;

	while (offset < num.length && num[offset] === 0) {
		offset++;
	}

	this.num = new Array(num.length - offset + shift);
	for (var i = 0; i < num.length - offset; i++) {
		this.num[i] = num[i + offset];
	}
}

QRPolynomial.prototype = {

	get : function(index) {
		return this.num[index];
	},
	
	getLength : function() {
		return this.num.length;
	},
	
	multiply : function(e) {
	
		var num = new Array(this.getLength() + e.getLength() - 1);
	
		for (var i = 0; i < this.getLength(); i++) {
			for (var j = 0; j < e.getLength(); j++) {
				num[i + j] ^= QRMath.gexp(QRMath.glog(this.get(i) ) + QRMath.glog(e.get(j) ) );
			}
		}
	
		return new QRPolynomial(num, 0);
	},
	
	mod : function(e) {
	
		if (this.getLength() - e.getLength() < 0) {
			return this;
		}
	
		var ratio = QRMath.glog(this.get(0) ) - QRMath.glog(e.get(0) );
	
		var num = new Array(this.getLength() );
		
		for (var i = 0; i < this.getLength(); i++) {
			num[i] = this.get(i);
		}
		
		for (var x = 0; x < e.getLength(); x++) {
			num[x] ^= QRMath.gexp(QRMath.glog(e.get(x) ) + ratio);
		}
	
		// recursive call
		return new QRPolynomial(num, 0).mod(e);
	}
};

module.exports = QRPolynomial;

},
'./QRRSBlock':function(module,require){
var QRErrorCorrectLevel = require('./QRErrorCorrectLevel');

function QRRSBlock(totalCount, dataCount) {
	this.totalCount = totalCount;
	this.dataCount  = dataCount;
}

QRRSBlock.RS_BLOCK_TABLE = [

	// L
	// M
	// Q
	// H

	// 1
	[1, 26, 19],
	[1, 26, 16],
	[1, 26, 13],
	[1, 26, 9],
	
	// 2
	[1, 44, 34],
	[1, 44, 28],
	[1, 44, 22],
	[1, 44, 16],

	// 3
	[1, 70, 55],
	[1, 70, 44],
	[2, 35, 17],
	[2, 35, 13],

	// 4		
	[1, 100, 80],
	[2, 50, 32],
	[2, 50, 24],
	[4, 25, 9],
	
	// 5
	[1, 134, 108],
	[2, 67, 43],
	[2, 33, 15, 2, 34, 16],
	[2, 33, 11, 2, 34, 12],
	
	// 6
	[2, 86, 68],
	[4, 43, 27],
	[4, 43, 19],
	[4, 43, 15],
	
	// 7		
	[2, 98, 78],
	[4, 49, 31],
	[2, 32, 14, 4, 33, 15],
	[4, 39, 13, 1, 40, 14],
	
	// 8
	[2, 121, 97],
	[2, 60, 38, 2, 61, 39],
	[4, 40, 18, 2, 41, 19],
	[4, 40, 14, 2, 41, 15],
	
	// 9
	[2, 146, 116],
	[3, 58, 36, 2, 59, 37],
	[4, 36, 16, 4, 37, 17],
	[4, 36, 12, 4, 37, 13],
	
	// 10		
	[2, 86, 68, 2, 87, 69],
	[4, 69, 43, 1, 70, 44],
	[6, 43, 19, 2, 44, 20],
	[6, 43, 15, 2, 44, 16],

	// 11
	[4, 101, 81],
	[1, 80, 50, 4, 81, 51],
	[4, 50, 22, 4, 51, 23],
	[3, 36, 12, 8, 37, 13],

	// 12
	[2, 116, 92, 2, 117, 93],
	[6, 58, 36, 2, 59, 37],
	[4, 46, 20, 6, 47, 21],
	[7, 42, 14, 4, 43, 15],

	// 13
	[4, 133, 107],
	[8, 59, 37, 1, 60, 38],
	[8, 44, 20, 4, 45, 21],
	[12, 33, 11, 4, 34, 12],

	// 14
	[3, 145, 115, 1, 146, 116],
	[4, 64, 40, 5, 65, 41],
	[11, 36, 16, 5, 37, 17],
	[11, 36, 12, 5, 37, 13],

	// 15
	[5, 109, 87, 1, 110, 88],
	[5, 65, 41, 5, 66, 42],
	[5, 54, 24, 7, 55, 25],
	[11, 36, 12],

	// 16
	[5, 122, 98, 1, 123, 99],
	[7, 73, 45, 3, 74, 46],
	[15, 43, 19, 2, 44, 20],
	[3, 45, 15, 13, 46, 16],

	// 17
	[1, 135, 107, 5, 136, 108],
	[10, 74, 46, 1, 75, 47],
	[1, 50, 22, 15, 51, 23],
	[2, 42, 14, 17, 43, 15],

	// 18
	[5, 150, 120, 1, 151, 121],
	[9, 69, 43, 4, 70, 44],
	[17, 50, 22, 1, 51, 23],
	[2, 42, 14, 19, 43, 15],

	// 19
	[3, 141, 113, 4, 142, 114],
	[3, 70, 44, 11, 71, 45],
	[17, 47, 21, 4, 48, 22],
	[9, 39, 13, 16, 40, 14],

	// 20
	[3, 135, 107, 5, 136, 108],
	[3, 67, 41, 13, 68, 42],
	[15, 54, 24, 5, 55, 25],
	[15, 43, 15, 10, 44, 16],

	// 21
	[4, 144, 116, 4, 145, 117],
	[17, 68, 42],
	[17, 50, 22, 6, 51, 23],
	[19, 46, 16, 6, 47, 17],

	// 22
	[2, 139, 111, 7, 140, 112],
	[17, 74, 46],
	[7, 54, 24, 16, 55, 25],
	[34, 37, 13],

	// 23
	[4, 151, 121, 5, 152, 122],
	[4, 75, 47, 14, 76, 48],
	[11, 54, 24, 14, 55, 25],
	[16, 45, 15, 14, 46, 16],

	// 24
	[6, 147, 117, 4, 148, 118],
	[6, 73, 45, 14, 74, 46],
	[11, 54, 24, 16, 55, 25],
	[30, 46, 16, 2, 47, 17],

	// 25
	[8, 132, 106, 4, 133, 107],
	[8, 75, 47, 13, 76, 48],
	[7, 54, 24, 22, 55, 25],
	[22, 45, 15, 13, 46, 16],

	// 26
	[10, 142, 114, 2, 143, 115],
	[19, 74, 46, 4, 75, 47],
	[28, 50, 22, 6, 51, 23],
	[33, 46, 16, 4, 47, 17],

	// 27
	[8, 152, 122, 4, 153, 123],
	[22, 73, 45, 3, 74, 46],
	[8, 53, 23, 26, 54, 24],
	[12, 45, 15, 28, 46, 16],

	// 28
	[3, 147, 117, 10, 148, 118],
	[3, 73, 45, 23, 74, 46],
	[4, 54, 24, 31, 55, 25],
	[11, 45, 15, 31, 46, 16],

	// 29
	[7, 146, 116, 7, 147, 117],
	[21, 73, 45, 7, 74, 46],
	[1, 53, 23, 37, 54, 24],
	[19, 45, 15, 26, 46, 16],

	// 30
	[5, 145, 115, 10, 146, 116],
	[19, 75, 47, 10, 76, 48],
	[15, 54, 24, 25, 55, 25],
	[23, 45, 15, 25, 46, 16],

	// 31
	[13, 145, 115, 3, 146, 116],
	[2, 74, 46, 29, 75, 47],
	[42, 54, 24, 1, 55, 25],
	[23, 45, 15, 28, 46, 16],

	// 32
	[17, 145, 115],
	[10, 74, 46, 23, 75, 47],
	[10, 54, 24, 35, 55, 25],
	[19, 45, 15, 35, 46, 16],

	// 33
	[17, 145, 115, 1, 146, 116],
	[14, 74, 46, 21, 75, 47],
	[29, 54, 24, 19, 55, 25],
	[11, 45, 15, 46, 46, 16],

	// 34
	[13, 145, 115, 6, 146, 116],
	[14, 74, 46, 23, 75, 47],
	[44, 54, 24, 7, 55, 25],
	[59, 46, 16, 1, 47, 17],

	// 35
	[12, 151, 121, 7, 152, 122],
	[12, 75, 47, 26, 76, 48],
	[39, 54, 24, 14, 55, 25],
	[22, 45, 15, 41, 46, 16],

	// 36
	[6, 151, 121, 14, 152, 122],
	[6, 75, 47, 34, 76, 48],
	[46, 54, 24, 10, 55, 25],
	[2, 45, 15, 64, 46, 16],

	// 37
	[17, 152, 122, 4, 153, 123],
	[29, 74, 46, 14, 75, 47],
	[49, 54, 24, 10, 55, 25],
	[24, 45, 15, 46, 46, 16],

	// 38
	[4, 152, 122, 18, 153, 123],
	[13, 74, 46, 32, 75, 47],
	[48, 54, 24, 14, 55, 25],
	[42, 45, 15, 32, 46, 16],

	// 39
	[20, 147, 117, 4, 148, 118],
	[40, 75, 47, 7, 76, 48],
	[43, 54, 24, 22, 55, 25],
	[10, 45, 15, 67, 46, 16],

	// 40
	[19, 148, 118, 6, 149, 119],
	[18, 75, 47, 31, 76, 48],
	[34, 54, 24, 34, 55, 25],
	[20, 45, 15, 61, 46, 16]
];

QRRSBlock.getRSBlocks = function(typeNumber, errorCorrectLevel) {
	
	var rsBlock = QRRSBlock.getRsBlockTable(typeNumber, errorCorrectLevel);
	
	if (rsBlock === undefined) {
		throw new Error("bad rs block @ typeNumber:" + typeNumber + "/errorCorrectLevel:" + errorCorrectLevel);
	}

	var length = rsBlock.length / 3;
	
	var list = [];
	
	for (var i = 0; i < length; i++) {

		var count = rsBlock[i * 3 + 0];
		var totalCount = rsBlock[i * 3 + 1];
		var dataCount  = rsBlock[i * 3 + 2];

		for (var j = 0; j < count; j++) {
			list.push(new QRRSBlock(totalCount, dataCount) );	
		}
	}
	
	return list;
};

QRRSBlock.getRsBlockTable = function(typeNumber, errorCorrectLevel) {

	switch(errorCorrectLevel) {
	case QRErrorCorrectLevel.L :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
	case QRErrorCorrectLevel.M :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
	case QRErrorCorrectLevel.Q :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
	case QRErrorCorrectLevel.H :
		return QRRSBlock.RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
	default :
		return undefined;
	}
};

module.exports = QRRSBlock;

},
'./QRUtil':function(module,require){
var QRMode = require('./QRMode');
var QRPolynomial = require('./QRPolynomial');
var QRMath = require('./QRMath');
var QRMaskPattern = require('./QRMaskPattern');

var QRUtil = {

    PATTERN_POSITION_TABLE : [
        [],
        [6, 18],
        [6, 22],
        [6, 26],
        [6, 30],
        [6, 34],
        [6, 22, 38],
        [6, 24, 42],
        [6, 26, 46],
        [6, 28, 50],
        [6, 30, 54],        
        [6, 32, 58],
        [6, 34, 62],
        [6, 26, 46, 66],
        [6, 26, 48, 70],
        [6, 26, 50, 74],
        [6, 30, 54, 78],
        [6, 30, 56, 82],
        [6, 30, 58, 86],
        [6, 34, 62, 90],
        [6, 28, 50, 72, 94],
        [6, 26, 50, 74, 98],
        [6, 30, 54, 78, 102],
        [6, 28, 54, 80, 106],
        [6, 32, 58, 84, 110],
        [6, 30, 58, 86, 114],
        [6, 34, 62, 90, 118],
        [6, 26, 50, 74, 98, 122],
        [6, 30, 54, 78, 102, 126],
        [6, 26, 52, 78, 104, 130],
        [6, 30, 56, 82, 108, 134],
        [6, 34, 60, 86, 112, 138],
        [6, 30, 58, 86, 114, 142],
        [6, 34, 62, 90, 118, 146],
        [6, 30, 54, 78, 102, 126, 150],
        [6, 24, 50, 76, 102, 128, 154],
        [6, 28, 54, 80, 106, 132, 158],
        [6, 32, 58, 84, 110, 136, 162],
        [6, 26, 54, 82, 110, 138, 166],
        [6, 30, 58, 86, 114, 142, 170]
    ],

    G15 : (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0),
    G18 : (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0),
    G15_MASK : (1 << 14) | (1 << 12) | (1 << 10)    | (1 << 4) | (1 << 1),

    getBCHTypeInfo : function(data) {
        var d = data << 10;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) >= 0) {
            d ^= (QRUtil.G15 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G15) ) );    
        }
        return ( (data << 10) | d) ^ QRUtil.G15_MASK;
    },

    getBCHTypeNumber : function(data) {
        var d = data << 12;
        while (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) >= 0) {
            d ^= (QRUtil.G18 << (QRUtil.getBCHDigit(d) - QRUtil.getBCHDigit(QRUtil.G18) ) );    
        }
        return (data << 12) | d;
    },

    getBCHDigit : function(data) {

        var digit = 0;

        while (data !== 0) {
            digit++;
            data >>>= 1;
        }

        return digit;
    },

    getPatternPosition : function(typeNumber) {
        return QRUtil.PATTERN_POSITION_TABLE[typeNumber - 1];
    },

    getMask : function(maskPattern, i, j) {
        
        switch (maskPattern) {
            
        case QRMaskPattern.PATTERN000 : return (i + j) % 2 === 0;
        case QRMaskPattern.PATTERN001 : return i % 2 === 0;
        case QRMaskPattern.PATTERN010 : return j % 3 === 0;
        case QRMaskPattern.PATTERN011 : return (i + j) % 3 === 0;
        case QRMaskPattern.PATTERN100 : return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 === 0;
        case QRMaskPattern.PATTERN101 : return (i * j) % 2 + (i * j) % 3 === 0;
        case QRMaskPattern.PATTERN110 : return ( (i * j) % 2 + (i * j) % 3) % 2 === 0;
        case QRMaskPattern.PATTERN111 : return ( (i * j) % 3 + (i + j) % 2) % 2 === 0;

        default :
            throw new Error("bad maskPattern:" + maskPattern);
        }
    },

    getErrorCorrectPolynomial : function(errorCorrectLength) {

        var a = new QRPolynomial([1], 0);

        for (var i = 0; i < errorCorrectLength; i++) {
            a = a.multiply(new QRPolynomial([1, QRMath.gexp(i)], 0) );
        }

        return a;
    },

    getLengthInBits : function(mode, type) {

        if (1 <= type && type < 10) {

            // 1 - 9

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 10;
            case QRMode.MODE_ALPHA_NUM  : return 9;
            case QRMode.MODE_8BIT_BYTE  : return 8;
            case QRMode.MODE_KANJI      : return 8;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 27) {

            // 10 - 26

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 12;
            case QRMode.MODE_ALPHA_NUM  : return 11;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 10;
            default :
                throw new Error("mode:" + mode);
            }

        } else if (type < 41) {

            // 27 - 40

            switch(mode) {
            case QRMode.MODE_NUMBER     : return 14;
            case QRMode.MODE_ALPHA_NUM  : return 13;
            case QRMode.MODE_8BIT_BYTE  : return 16;
            case QRMode.MODE_KANJI      : return 12;
            default :
                throw new Error("mode:" + mode);
            }

        } else {
            throw new Error("type:" + type);
        }
    },

    getLostPoint : function(qrCode) {
        
        var moduleCount = qrCode.getModuleCount();
        var lostPoint = 0;
        var row = 0; 
        var col = 0;

        
        // LEVEL1
        
        for (row = 0; row < moduleCount; row++) {

            for (col = 0; col < moduleCount; col++) {

                var sameCount = 0;
                var dark = qrCode.isDark(row, col);

                for (var r = -1; r <= 1; r++) {

                    if (row + r < 0 || moduleCount <= row + r) {
                        continue;
                    }

                    for (var c = -1; c <= 1; c++) {

                        if (col + c < 0 || moduleCount <= col + c) {
                            continue;
                        }

                        if (r === 0 && c === 0) {
                            continue;
                        }

                        if (dark === qrCode.isDark(row + r, col + c) ) {
                            sameCount++;
                        }
                    }
                }

                if (sameCount > 5) {
                    lostPoint += (3 + sameCount - 5);
                }
            }
        }

        // LEVEL2

        for (row = 0; row < moduleCount - 1; row++) {
            for (col = 0; col < moduleCount - 1; col++) {
                var count = 0;
                if (qrCode.isDark(row,     col    ) ) count++;
                if (qrCode.isDark(row + 1, col    ) ) count++;
                if (qrCode.isDark(row,     col + 1) ) count++;
                if (qrCode.isDark(row + 1, col + 1) ) count++;
                if (count === 0 || count === 4) {
                    lostPoint += 3;
                }
            }
        }

        // LEVEL3

        for (row = 0; row < moduleCount; row++) {
            for (col = 0; col < moduleCount - 6; col++) {
                if (qrCode.isDark(row, col) && 
                        !qrCode.isDark(row, col + 1) && 
                         qrCode.isDark(row, col + 2) && 
                         qrCode.isDark(row, col + 3) && 
                         qrCode.isDark(row, col + 4) && 
                        !qrCode.isDark(row, col + 5) && 
                         qrCode.isDark(row, col + 6) ) {
                    lostPoint += 40;
                }
            }
        }

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount - 6; row++) {
                if (qrCode.isDark(row, col) &&
                        !qrCode.isDark(row + 1, col) &&
                         qrCode.isDark(row + 2, col) &&
                         qrCode.isDark(row + 3, col) &&
                         qrCode.isDark(row + 4, col) &&
                        !qrCode.isDark(row + 5, col) &&
                         qrCode.isDark(row + 6, col) ) {
                    lostPoint += 40;
                }
            }
        }

        // LEVEL4
        
        var darkCount = 0;

        for (col = 0; col < moduleCount; col++) {
            for (row = 0; row < moduleCount; row++) {
                if (qrCode.isDark(row, col) ) {
                    darkCount++;
                }
            }
        }
        
        var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
        lostPoint += ratio * 10;

        return lostPoint;       
    }

};

module.exports = QRUtil;

},
'./index':function(module,require){
//---------------------------------------------------------------------
// QRCode for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//   http://www.opensource.org/licenses/mit-license.php
//
// The word "QR Code" is registered trademark of 
// DENSO WAVE INCORPORATED
//   http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------
// Modified to work in node for this project (and some refactoring)
//---------------------------------------------------------------------

var QR8bitByte = require('./QR8bitByte');
var QRUtil = require('./QRUtil');
var QRPolynomial = require('./QRPolynomial');
var QRRSBlock = require('./QRRSBlock');
var QRBitBuffer = require('./QRBitBuffer');

function QRCode(typeNumber, errorCorrectLevel) {
	this.typeNumber = typeNumber;
	this.errorCorrectLevel = errorCorrectLevel;
	this.modules = null;
	this.moduleCount = 0;
	this.dataCache = null;
	this.dataList = [];
}

QRCode.prototype = {
	
	addData : function(data) {
		var newData = new QR8bitByte(data);
		this.dataList.push(newData);
		this.dataCache = null;
	},
	
	isDark : function(row, col) {
		if (row < 0 || this.moduleCount <= row || col < 0 || this.moduleCount <= col) {
			throw new Error(row + "," + col);
		}
		return this.modules[row][col];
	},

	getModuleCount : function() {
		return this.moduleCount;
	},
	
	make : function() {
		// Calculate automatically typeNumber if provided is < 1
		if (this.typeNumber < 1 ){
			var typeNumber = 1;
			for (typeNumber = 1; typeNumber < 40; typeNumber++) {
				var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, this.errorCorrectLevel);

				var buffer = new QRBitBuffer();
				var totalDataCount = 0;
				for (var i = 0; i < rsBlocks.length; i++) {
					totalDataCount += rsBlocks[i].dataCount;
				}

				for (var x = 0; x < this.dataList.length; x++) {
					var data = this.dataList[x];
					buffer.put(data.mode, 4);
					buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
					data.write(buffer);
				}
				if (buffer.getLengthInBits() <= totalDataCount * 8)
					break;
			}
			this.typeNumber = typeNumber;
		}
		this.makeImpl(false, this.getBestMaskPattern() );
	},
	
	makeImpl : function(test, maskPattern) {
		
		this.moduleCount = this.typeNumber * 4 + 17;
		this.modules = new Array(this.moduleCount);
		
		for (var row = 0; row < this.moduleCount; row++) {
			
			this.modules[row] = new Array(this.moduleCount);
			
			for (var col = 0; col < this.moduleCount; col++) {
				this.modules[row][col] = null;//(col + row) % 3;
			}
		}
	
		this.setupPositionProbePattern(0, 0);
		this.setupPositionProbePattern(this.moduleCount - 7, 0);
		this.setupPositionProbePattern(0, this.moduleCount - 7);
		this.setupPositionAdjustPattern();
		this.setupTimingPattern();
		this.setupTypeInfo(test, maskPattern);
		
		if (this.typeNumber >= 7) {
			this.setupTypeNumber(test);
		}
	
		if (this.dataCache === null) {
			this.dataCache = QRCode.createData(this.typeNumber, this.errorCorrectLevel, this.dataList);
		}
	
		this.mapData(this.dataCache, maskPattern);
	},

	setupPositionProbePattern : function(row, col)  {
		
		for (var r = -1; r <= 7; r++) {
			
			if (row + r <= -1 || this.moduleCount <= row + r) continue;
			
			for (var c = -1; c <= 7; c++) {
				
				if (col + c <= -1 || this.moduleCount <= col + c) continue;
				
				if ( (0 <= r && r <= 6 && (c === 0 || c === 6) ) || 
                     (0 <= c && c <= 6 && (r === 0 || r === 6) ) || 
                     (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
					this.modules[row + r][col + c] = true;
				} else {
					this.modules[row + r][col + c] = false;
				}
			}		
		}		
	},
	
	getBestMaskPattern : function() {
	
		var minLostPoint = 0;
		var pattern = 0;
	
		for (var i = 0; i < 8; i++) {
			
			this.makeImpl(true, i);
	
			var lostPoint = QRUtil.getLostPoint(this);
	
			if (i === 0 || minLostPoint >  lostPoint) {
				minLostPoint = lostPoint;
				pattern = i;
			}
		}
	
		return pattern;
	},
	
	createMovieClip : function(target_mc, instance_name, depth) {
	
		var qr_mc = target_mc.createEmptyMovieClip(instance_name, depth);
		var cs = 1;
	
		this.make();

		for (var row = 0; row < this.modules.length; row++) {
			
			var y = row * cs;
			
			for (var col = 0; col < this.modules[row].length; col++) {
	
				var x = col * cs;
				var dark = this.modules[row][col];
			
				if (dark) {
					qr_mc.beginFill(0, 100);
					qr_mc.moveTo(x, y);
					qr_mc.lineTo(x + cs, y);
					qr_mc.lineTo(x + cs, y + cs);
					qr_mc.lineTo(x, y + cs);
					qr_mc.endFill();
				}
			}
		}
		
		return qr_mc;
	},

	setupTimingPattern : function() {
		
		for (var r = 8; r < this.moduleCount - 8; r++) {
			if (this.modules[r][6] !== null) {
				continue;
			}
			this.modules[r][6] = (r % 2 === 0);
		}
	
		for (var c = 8; c < this.moduleCount - 8; c++) {
			if (this.modules[6][c] !== null) {
				continue;
			}
			this.modules[6][c] = (c % 2 === 0);
		}
	},
	
	setupPositionAdjustPattern : function() {
	
		var pos = QRUtil.getPatternPosition(this.typeNumber);
		
		for (var i = 0; i < pos.length; i++) {
		
			for (var j = 0; j < pos.length; j++) {
			
				var row = pos[i];
				var col = pos[j];
				
				if (this.modules[row][col] !== null) {
					continue;
				}
				
				for (var r = -2; r <= 2; r++) {
				
					for (var c = -2; c <= 2; c++) {
					
						if (Math.abs(r) === 2 || 
                            Math.abs(c) === 2 ||
                            (r === 0 && c === 0) ) {
							this.modules[row + r][col + c] = true;
						} else {
							this.modules[row + r][col + c] = false;
						}
					}
				}
			}
		}
	},
	
	setupTypeNumber : function(test) {
	
		var bits = QRUtil.getBCHTypeNumber(this.typeNumber);
        var mod;
	
		for (var i = 0; i < 18; i++) {
			mod = (!test && ( (bits >> i) & 1) === 1);
			this.modules[Math.floor(i / 3)][i % 3 + this.moduleCount - 8 - 3] = mod;
		}
	
		for (var x = 0; x < 18; x++) {
			mod = (!test && ( (bits >> x) & 1) === 1);
			this.modules[x % 3 + this.moduleCount - 8 - 3][Math.floor(x / 3)] = mod;
		}
	},
	
	setupTypeInfo : function(test, maskPattern) {
	
		var data = (this.errorCorrectLevel << 3) | maskPattern;
		var bits = QRUtil.getBCHTypeInfo(data);
        var mod;
	
		// vertical		
		for (var v = 0; v < 15; v++) {
	
			mod = (!test && ( (bits >> v) & 1) === 1);
	
			if (v < 6) {
				this.modules[v][8] = mod;
			} else if (v < 8) {
				this.modules[v + 1][8] = mod;
			} else {
				this.modules[this.moduleCount - 15 + v][8] = mod;
			}
		}
	
		// horizontal
		for (var h = 0; h < 15; h++) {
	
			mod = (!test && ( (bits >> h) & 1) === 1);
			
			if (h < 8) {
				this.modules[8][this.moduleCount - h - 1] = mod;
			} else if (h < 9) {
				this.modules[8][15 - h - 1 + 1] = mod;
			} else {
				this.modules[8][15 - h - 1] = mod;
			}
		}
	
		// fixed module
		this.modules[this.moduleCount - 8][8] = (!test);
	
	},
	
	mapData : function(data, maskPattern) {
		
		var inc = -1;
		var row = this.moduleCount - 1;
		var bitIndex = 7;
		var byteIndex = 0;
		
		for (var col = this.moduleCount - 1; col > 0; col -= 2) {
	
			if (col === 6) col--;
	
			while (true) {
	
				for (var c = 0; c < 2; c++) {
					
					if (this.modules[row][col - c] === null) {
						
						var dark = false;
	
						if (byteIndex < data.length) {
							dark = ( ( (data[byteIndex] >>> bitIndex) & 1) === 1);
						}
	
						var mask = QRUtil.getMask(maskPattern, row, col - c);
	
						if (mask) {
							dark = !dark;
						}
						
						this.modules[row][col - c] = dark;
						bitIndex--;
	
						if (bitIndex === -1) {
							byteIndex++;
							bitIndex = 7;
						}
					}
				}
								
				row += inc;
	
				if (row < 0 || this.moduleCount <= row) {
					row -= inc;
					inc = -inc;
					break;
				}
			}
		}
		
	}

};

QRCode.PAD0 = 0xEC;
QRCode.PAD1 = 0x11;

QRCode.createData = function(typeNumber, errorCorrectLevel, dataList) {
	
	var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectLevel);
	
	var buffer = new QRBitBuffer();
	
	for (var i = 0; i < dataList.length; i++) {
		var data = dataList[i];
		buffer.put(data.mode, 4);
		buffer.put(data.getLength(), QRUtil.getLengthInBits(data.mode, typeNumber) );
		data.write(buffer);
	}

	// calc num max data.
	var totalDataCount = 0;
	for (var x = 0; x < rsBlocks.length; x++) {
		totalDataCount += rsBlocks[x].dataCount;
	}

	if (buffer.getLengthInBits() > totalDataCount * 8) {
		throw new Error("code length overflow. (" + 
            buffer.getLengthInBits() + 
            ">" +  
            totalDataCount * 8 + 
            ")");
	}

	// end code
	if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
		buffer.put(0, 4);
	}

	// padding
	while (buffer.getLengthInBits() % 8 !== 0) {
		buffer.putBit(false);
	}

	// padding
	while (true) {
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD0, 8);
		
		if (buffer.getLengthInBits() >= totalDataCount * 8) {
			break;
		}
		buffer.put(QRCode.PAD1, 8);
	}

	return QRCode.createBytes(buffer, rsBlocks);
};

QRCode.createBytes = function(buffer, rsBlocks) {

	var offset = 0;
	
	var maxDcCount = 0;
	var maxEcCount = 0;
	
	var dcdata = new Array(rsBlocks.length);
	var ecdata = new Array(rsBlocks.length);
	
	for (var r = 0; r < rsBlocks.length; r++) {

		var dcCount = rsBlocks[r].dataCount;
		var ecCount = rsBlocks[r].totalCount - dcCount;

		maxDcCount = Math.max(maxDcCount, dcCount);
		maxEcCount = Math.max(maxEcCount, ecCount);
		
		dcdata[r] = new Array(dcCount);
		
		for (var i = 0; i < dcdata[r].length; i++) {
			dcdata[r][i] = 0xff & buffer.buffer[i + offset];
		}
		offset += dcCount;
		
		var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
		var rawPoly = new QRPolynomial(dcdata[r], rsPoly.getLength() - 1);

		var modPoly = rawPoly.mod(rsPoly);
		ecdata[r] = new Array(rsPoly.getLength() - 1);
		for (var x = 0; x < ecdata[r].length; x++) {
            var modIndex = x + modPoly.getLength() - ecdata[r].length;
			ecdata[r][x] = (modIndex >= 0)? modPoly.get(modIndex) : 0;
		}

	}
	
	var totalCodeCount = 0;
	for (var y = 0; y < rsBlocks.length; y++) {
		totalCodeCount += rsBlocks[y].totalCount;
	}

	var data = new Array(totalCodeCount);
	var index = 0;

	for (var z = 0; z < maxDcCount; z++) {
		for (var s = 0; s < rsBlocks.length; s++) {
			if (z < dcdata[s].length) {
				data[index++] = dcdata[s][z];
			}
		}
	}

	for (var xx = 0; xx < maxEcCount; xx++) {
		for (var t = 0; t < rsBlocks.length; t++) {
			if (xx < ecdata[t].length) {
				data[index++] = ecdata[t][xx];
			}
		}
	}

	return data;

};

module.exports = QRCode;

},
}
const cache={}
function load(k){if(!cache[k]){const m=cache[k]={exports:{}};modules[k](m,load)}return cache[k].exports}
return load('./index')
})()
