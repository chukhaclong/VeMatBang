'use strict';
const $ = id => document.getElementById(id);
const canvas = $('plan'), ctx = canvas.getContext('2d');
const storageKey = 'mat-bang-studio-v1';
const modes = {select:'Chọn',wall:'Tường',door:'Cửa đi',window:'Cửa sổ',bed:'Giường',table:'Bàn',stairs:'Cầu thang',pan:'Di chuyển'};
const symbols = {door:[.9,.9],window:[1.2,.16],bed:[1.6,2],table:[1.4,.8],stairs:[1,2.6]};
const sample = [
  ...[[0,0,8,0],[8,0,8,6],[8,6,0,6],[0,6,0,0],[4.5,0,4.5,3.5],[4.5,4.4,4.5,6],[4.5,3.5,8,3.5]].map(([x,y,a,b])=>({type:'wall',x,y,a,b})),
  {type:'door',x:4.5,y:4.4,angle:270},{type:'window',x:1.5,y:0,angle:0},
  {type:'window',x:6,y:0,angle:0},{type:'bed',x:5.8,y:1,angle:0},
  {type:'table',x:1.4,y:2.2,angle:0},{type:'stairs',x:.6,y:3,angle:0}
];
let items = structuredClone(sample), mode = 'select', selected = -1, start, hover, drag;
let scale = 65, origin = [0,0], width = 0, height = 0;
const undo = [], redo = [];
try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  if (Array.isArray(saved)) items = saved;
} catch {}
function notice(message) { $('hint').textContent = message; }
function sync() {
  try { localStorage.setItem(storageKey,JSON.stringify(items)); } catch {}
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;
  $('delete').disabled = selected < 0;
  $('rotate').disabled = selected < 0 || items[selected]?.type === 'wall';
  draw();
}
function change(next) {
  undo.push(items);
  redo.length = 0;
  items = next;
  selected = -1;
  sync();
}
function history(from,to) {
  if (!from.length) return;
  to.push(items);
  items = from.pop();
  selected = -1;
  start = undefined;
  sync();
}
function line(c,x,y,a,b) { c.beginPath(); c.moveTo(x,y); c.lineTo(a,b); c.stroke(); }
function renderItem(c,item,s,active=false) {
  const {type,x,y,a,b,angle}=item;
  c.save();
  c.translate(x,y);
  c.lineWidth = 1.35/s;
  c.strokeStyle = active ? '#078468' : '#43645b';
  c.fillStyle = active ? '#0d876d' : '#25423b';
  if (type === 'wall') {
    c.lineWidth = .13;
    line(c,0,0,a-x,b-y);
    if ($('dims').checked) {
      const dx=a-x,dy=b-y,L=Math.hypot(dx,dy);
      let direction=Math.atan2(dy,dx);
      if(direction>Math.PI/2 || direction< -Math.PI/2) direction+=Math.PI;
      c.translate(dx/2,dy/2);
      c.rotate(direction);
      c.font = 12/s+'px Segoe UI';
      c.textAlign='center';
      c.fillText(L.toFixed(2)+' m',0,-.12);
    }
  } else {
    const [w,h]=symbols[type];
    c.rotate(angle*Math.PI/180);
    c.fillStyle = active ? '#a8e3cd' : '#e1eee8';
    if (type === 'door') {
      c.fillStyle='#fbfcfb';
      c.fillRect(0,-.085,w,.17);
      line(c,0,0,0,h);
      c.beginPath(); c.arc(0,0,w,0,Math.PI/2); c.stroke();
    } else {
      const top = type === 'window' ? -h/2 : 0;
      c.fillRect(0,top,w,h);
      c.strokeRect(0,top,w,h);
      if (type === 'window') line(c,0,0,w,0);
      if (type === 'bed') {
        c.strokeRect(.12,.13,.61,.42);
        c.strokeRect(.86,.13,.61,.42);
        line(c,0,.67,w,.67);
      }
      if (type === 'stairs') {
        for(let i=1;i<10;i++) line(c,0,i*h/10,w,i*h/10);
        line(c,w/2,h-.15,w/2,.2);
        line(c,w/2,.2,w/2-.15,.4);
        line(c,w/2,.2,w/2+.15,.4);
      }
    }
  }
  c.restore();
}
function draw() {
  if(!width) return;
  ctx.fillStyle='#fbfcfb';
  ctx.fillRect(0,0,width,height);
  const step=scale>=48?scale/4:scale;
  for(let x=((origin[0]%step)+step)%step;x<width;x+=step){
    ctx.strokeStyle=Math.abs((x-origin[0])/scale-Math.round((x-origin[0])/scale))<.01?'#d5e1dc':'#edf2ef';
    line(ctx,x,0,x,height);
  }
  for(let y=((origin[1]%step)+step)%step;y<height;y+=step){
    ctx.strokeStyle=Math.abs((y-origin[1])/scale-Math.round((y-origin[1])/scale))<.01?'#d5e1dc':'#edf2ef';
    line(ctx,0,y,width,y);
  }
  ctx.save();
  ctx.translate(...origin);
  ctx.scale(scale,scale);
  items.forEach((item,i)=>renderItem(ctx,item,scale,i===selected));
  if (hover && symbols[mode]) {
    ctx.globalAlpha=.6;
    renderItem(ctx,{type:mode,x:hover[0],y:hover[1],angle:0},scale,true);
  }
  if(start && mode==='wall'){
    const end=hover||start;
    ctx.strokeStyle='#0d876d'; ctx.lineWidth=2/scale; ctx.setLineDash([5/scale,4/scale]);
    line(ctx,...start,...end);
    ctx.setLineDash([]);
    ctx.fillStyle='#0d876d'; ctx.beginPath(); ctx.arc(...start,4/scale,0,Math.PI*2); ctx.fill();
  }
  ctx.restore();
}
function bounds() {
  const points=items.flatMap(({type,x,y,a,b,angle})=>{
    if(type==='wall') return [[x,y],[a,b]];
    const [w,h]=symbols[type], r=angle*Math.PI/180;
    const top=type==='window'?-h/2:0;
    return [[0,top],[w,top],[0,top+h],[w,top+h]].map(([u,v])=>[x+u*Math.cos(r)-v*Math.sin(r),y+u*Math.sin(r)+v*Math.cos(r)]);
  });
  if(!points.length) return [0,0,8,6];
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
}
function fit() {
  const [x,y,a,b]=bounds();
  scale=Math.max(1,Math.min(120,(width-64)/Math.max(a-x,1),(height-84)/Math.max(b-y,1)));
  origin=[width/2-(x+a)*scale/2,height/2-(y+b)*scale/2];
  draw();
}
function zoom(f,x=width/2,y=height/2) {
  const next=Math.max(1,Math.min(320,scale*f));
  origin=[x-(x-origin[0])*next/scale,y-(y-origin[1])*next/scale];
  scale=next; draw();
}
new ResizeObserver(()=>{
  const size=canvas.getBoundingClientRect(), first=!width;
  origin=[origin[0]+(size.width-width)/2,origin[1]+(size.height-height)/2];
  width=size.width; height=size.height;
  const ratio=devicePixelRatio||1;
  canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  if(first) fit(); else draw();
}).observe(canvas);
function button(parent,label,callback,id) {
  const b=document.createElement('button');
  b.type='button'; b.textContent=label; b.onclick=callback;
  if(id) b.id=id;
  parent.append(b); return b;
}
function tool(next) {
  if (mode!==next) start=undefined;
  mode=next;
  hover=undefined;
  canvas.style.cursor=mode==='pan'?'grab':mode==='select'?'default':'crosshair';
  for (const key of Object.keys(modes)){
    $('mode-'+key).classList.toggle('active',key===mode);
    $('mode-'+key).setAttribute('aria-pressed',key===mode);
  }
  notice(mode==='wall'?'Chọn điểm đầu, sau đó chọn điểm cuối hoặc nhập chiều dài.':mode==='select'?'Chọn một đối tượng để xoay hoặc xóa.':mode==='pan'?'Kéo để di chuyển khung vẽ.':'Chạm vào lưới để đặt '+modes[mode].toLowerCase()+'.');
  draw();
}
for(const [key,label] of Object.entries(modes)) button($('tools'),label,()=>tool(key),'mode-'+key);
button($('tools'),'Hoàn tác',()=>history(undo,redo),'undo');
button($('tools'),'Làm lại',()=>history(redo,undo),'redo');
button($('tools'),'Xoay 90°',()=>{
  const index=selected;
  if(index<0 || items[index].type==='wall') return;
  change(items.map((item,i)=>i===index?{...item,angle:(item.angle+90)%360}:item));
  selected=index;sync();
},'rotate');
function removeSelected(){ if(selected>=0) change(items.filter((_,i)=>i!==selected)); }
button($('tools'),'Xóa',removeSelected,'delete');
function point(event, snap) {
  const r=canvas.getBoundingClientRect();
  const p=[(event.clientX-r.left-origin[0])/scale,(event.clientY-r.top-origin[1])/scale];
  return snap&&$('snap').checked?p.map(v=>Math.round(v*4)/4):p;
}
function addWall(from,to) {
  if(Math.hypot(to[0]-from[0],to[1]-from[1])<.001) throw Error('Hai đầu tường phải khác nhau.');
  change([...items,{type:'wall',x:from[0],y:from[1],a:to[0],b:to[1]}]);
  notice('Đã thêm tường '+Math.hypot(to[0]-from[0],to[1]-from[1]).toFixed(2)+' m.');
}
canvas.addEventListener('pointerdown',event=>{
  if(event.button===1 || (event.button===0&&mode==='pan')){
    drag={id:event.pointerId,x:event.clientX,y:event.clientY};
    canvas.setPointerCapture(event.pointerId);event.preventDefault(); return;
  }
  if(event.button!==0)return;
  const [x,y]=point(event,true);
  if(mode==='wall') {
    if(start) {
      try{addWall(start,[x,y]);start=[x,y];}catch(e){notice(e.message);}
    } else {start=[x,y];notice('Chọn điểm cuối hoặc dùng bàn phím hướng.');}
  } else if(symbols[mode]) {
    change([...items,{type:mode,x,y,angle:0}]);notice('Đã đặt '+modes[mode].toLowerCase()+'.');
  } else {
    const [px,py]=point(event,false);
    selected=items.findLastIndex(item=>{
      const dx=px-item.x,dy=py-item.y,pad=10/scale;
      if(item.type==='wall'){
        const a=item.a-item.x,b=item.b-item.y,t=Math.max(0,Math.min(1,(dx*a+dy*b)/(a*a+b*b)));
        return Math.hypot(dx-a*t,dy-b*t)<pad;
      }
      const r=item.angle*Math.PI/180,u=dx*Math.cos(r)+dy*Math.sin(r),v=-dx*Math.sin(r)+dy*Math.cos(r);
      const [w,h]=symbols[item.type],top=item.type==='window'?-h/2:0;
      return u>=-pad&&v>=top-pad&&u<=w+pad&&v<=top+h+pad;
    });
    notice(selected<0?'Chọn một đối tượng để xoay hoặc xóa.':'Đã chọn '+modes[items[selected].type].toLowerCase()+'.');
    sync();
  }
  draw();
});
canvas.addEventListener('pointermove',event=>{
  if(drag?.id===event.pointerId){
    origin[0]+=event.clientX-drag.x; origin[1]+=event.clientY-drag.y;
    drag.x=event.clientX;drag.y=event.clientY;
  }
  hover=point(event,true);
  $('coords').textContent=hover.map(n=>n.toFixed(2)).join(', ')+' m';
  draw();
});
canvas.addEventListener('lostpointercapture',()=>{drag=undefined;});
canvas.addEventListener('pointerleave',()=>{hover=undefined;draw();});
canvas.addEventListener('wheel',event=>{
  event.preventDefault();
  const r=canvas.getBoundingClientRect();
  zoom(event.deltaY<0?1.15:1/1.15,event.clientX-r.left,event.clientY-r.top);
},{passive:false});
for(const key of ['7','8','9','4','5','6','1','2','3','.','0','⌫']){
  button($('keys'),key,()=>{
    const field=$('distance');
    if(key==='⌫') field.value=field.value.slice(0,-1);
    else if(key!=='.'||!/[.,]/.test(field.value)) field.value+=key;
  });
}
$('directions').onclick=event=>{
  const dir=event.target.closest('[data-dir]')?.dataset.dir;
  if(!dir)return;
  const distance=Number($('distance').value.trim().replace(',','.'));
  if(!(distance>0&&distance<=1000)) return notice('Nhập chiều dài từ trên 0 đến 1000 m.');
  if(mode!=='wall'||!start)return notice('Chọn Tường rồi chạm điểm đầu trên lưới.');
  const to=dir.split(',').map((v,i)=>start[i]+Number(v)*distance);
  addWall(start,to);start=to;hover=undefined;draw();
};
const commands={CUA:'door',CUASO:'window',GIUONG:'bed',BAN:'table',CAUTHANG:'stairs'};
function parsePoint(token) {
  if(!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+),[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(token||'')) throw Error('Nhập tọa độ dạng X,Y, ví dụ 2.5,3.');
  const p=token.split(',').map(Number);
  if(p.some(v=>Math.abs(v)>10000)) throw Error('Tọa độ phải nằm trong khoảng ±10000 m.');
  return p;
}
function execute(command) {
  const [key,...args]=command.trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('Đ','D').split(/\s+/);
  if(key==='TUONG'&&args.length===2) addWall(parsePoint(args[0]),parsePoint(args[1]));
  else if(key==='PHONG'&&args.length===2){
    const [x,y]=parsePoint(args[0]),[a,b]=parsePoint(args[1]);
    if(x===a||y===b) throw Error('Phòng cần có chiều rộng và chiều dài lớn hơn 0.');
    change([...items,...[[x,y,a,y],[a,y,a,b],[a,b,x,b],[x,b,x,y]].map(([x,y,a,b])=>({type:'wall',x,y,a,b}))]);
    notice('Đã thêm phòng.');
  } else if(Object.hasOwn(commands,key)&&args.length>=1&&args.length<=2){
    const [x,y]=parsePoint(args[0]),angle=Number(args[1]??0);
    if(!Number.isFinite(angle)) throw Error('Góc xoay phải là số.');
    change([...items,{type:commands[key],x,y,angle:angle%360}]);
    notice('Đã đặt '+modes[commands[key]].toLowerCase()+'.');
  } else throw Error('Kiểm tra cú pháp hoặc chọn một lệnh mẫu.');
  start=undefined; hover=undefined; fit();
}
for(const example of ['TUONG 0,0 5,0','PHONG 0,0 5,4','CUA 2,0 0','CUASO 1,0 0','GIUONG 1,1 90','BAN 2,2','CAUTHANG 4,1 0']){
  button($('examples'),example,()=>{$('cmd').value=example;$('cmd').focus();});
}
$('command').onsubmit=event=>{
  event.preventDefault();
  try{execute($('cmd').value);$('cmd').value='';}catch(e){notice(e.message);}
};
$('new').onclick=()=>{change([]);tool('wall');start=undefined;fit();notice('Đã tạo bản vẽ mới. Có thể hoàn tác để khôi phục bản trước.');};
$('sample').onclick=()=>{change(structuredClone(sample));start=undefined;tool('select');fit();};
$('fit').onclick=fit;
$('plus').onclick=()=>zoom(1.25);
$('minus').onclick=()=>zoom(.8);
$('dims').onchange=draw;
$('export').onclick=()=>{
  if(!items.length)return notice('Thêm đối tượng trước khi xuất bản vẽ.');
  const [x,y,a,b]=bounds(),s=1500/Math.max(a-x,b-y,1);
  const out=document.createElement('canvas');
  out.width=Math.ceil((a-x)*s+100);out.height=Math.ceil((b-y)*s+100);
  const c=out.getContext('2d');
  c.fillStyle='#fbfcfb';c.fillRect(0,0,out.width,out.height);
  c.translate(50-x*s,50-y*s);c.scale(s,s);
  items.forEach(item=>renderItem(c,item,s));
  out.toBlob(blob=>{
    if(!blob)return notice('Không thể tạo tệp PNG.');
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download='mat-bang.png';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
    notice('Đã tạo tệp mat-bang.png.');
  });
};
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'){start=undefined;selected=-1;tool('select');sync();return;}
  if(event.target.matches('input,textarea'))return;
  if(event.key==='Delete')removeSelected();
  if((event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){
    event.preventDefault();
    if(event.shiftKey||event.key.toLowerCase()==='y') history(redo,undo);
    else history(undo,redo);
  }
});
tool('select');sync();
