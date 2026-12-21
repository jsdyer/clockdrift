import {limits, presets} from './config.mjs';
import {simulate, parseCSV, analyze, toCSV, landmarks, interval} from './model.mjs';

const $ = id=>document.getElementById(id);
const show = (id, value)=>{$(id).textContent=value;};
const fmt = (v, digits=3, signed=false)=>{
  if(v==null) return '—';
  const compact=Math.abs(v)>=1e5 || (v!==0 && Math.abs(v)<10**-digits);
  const label=compact ? v.toExponential(2) : String(Number(v.toFixed(digits)));
  return (signed && v>0 ? '+' : '') + label.replace(/^-/, '−');
};
const stamp = t=>new Date(t).toISOString().replace('T',' ').replace('.000Z','Z').replace('Z',' UTC');
let data=[], result, metric='rtt', lastSegment=false, loadId=0, selected=0;
let anchor=null, marks={};
const styles={offset:'#ff9966',rtt:'#66e0d2',temp:'#dbb8ff'};
const pad=65, right=12;

function draw(id,key) {
  const canvas=$(id), w=canvas.clientWidth, h=canvas.clientHeight;
  if(!w || !h) return;
  const ratio=window.devicePixelRatio||1;
  canvas.width=Math.round(w*ratio); canvas.height=Math.round(h*ratio);
  const ctx=canvas.getContext('2d');
  ctx.scale(ratio,ratio);
  const {rows,base,ppm,jumps}=result;
  ctx.font='11px monospace';
  ctx.fillStyle='#a1b7c4';
  const values=rows.map(r=>r[key]).filter(v=>v!=null);
  if(!values.length){
    ctx.fillText(key==='rtt'?'No delay readings':'No temperature readings',10,30);
    return;
  }
  const elapsed=rows.at(-1).time-rows[0].time;
  if(key==='offset' && ppm!=null) values.push(base,base+elapsed*ppm/1e6);
  let lo=values.reduce((a,v)=>Math.min(a,v)), hi=values.reduce((a,v)=>Math.max(a,v));
  const margin=(hi-lo)*.08 || 1;
  lo=key==='rtt'?0:lo-margin;
  hi+=margin;
  const end=h-28, width=w-pad-right, bands=key==='offset'?4:2;
  const x=i=>pad+width*(elapsed ? (rows[i].time-rows[0].time)/elapsed : .5);
  const y=v=>end-(v-lo)/(hi-lo)*(end-10);
  function line(x1,y1,x2,y2,style,thick=1,dash=[]){
    ctx.strokeStyle=style;
    ctx.lineWidth=thick;
    ctx.setLineDash(dash);
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
  }
  ctx.textAlign='right';
  for(let i=0;i<=bands;i++){
    const v=lo+i*(hi-lo)/bands;
    line(pad,y(v),w-right,y(v),'#304553');
    const digits=Math.max(0,Math.min(8,Math.ceil(-Math.log10((hi-lo)/bands))+1));
    ctx.fillText(fmt(v,digits),pad-8,y(v)+3,54);
  }
  if(lo<0 && hi>0) line(pad,y(0),w-right,y(0),'#7c949e',1,[3,4]);
  const ticks=elapsed ? (w<500?2:elapsed===7*86400000?7:6) : 0;
  for(let i=0;i<=ticks;i++){
    const fraction=ticks?i/ticks:.5, px=pad+fraction*width;
    const date=new Date(rows[0].time+elapsed*fraction).toISOString();
    let label=date.slice(5,10);
    // Short, irregular or multi-day windows need unambiguous tick labels.
    if(elapsed>=86400000*365) label=date.slice(0,10);
    else if(elapsed>=86400000 && date.slice(11,16)!=='00:00') label+=' '+date.slice(11,16);
    else if(elapsed<86400000) label=date.slice(11,elapsed<3600000 ? 19 : 16);
    if(elapsed<60000) label=date.slice(14,23);
    line(px,10,px,end,'#263b48');
    ctx.textAlign=!ticks?'center':i===0?'left':i===ticks?'right':'center';
    ctx.fillText(label,px,h-8,Math.min(76,width/Math.max(1,ticks)*.79));
  }
  if(anchor!==null){
    const pinX=x(anchor), cursorX=x(selected);
    ctx.fillStyle='#ffe99918';
    ctx.fillRect(Math.min(pinX,cursorX),10,Math.abs(pinX-cursorX),end-10);
    line(pinX,8,pinX,end,'#ffe08c',1.5,[5,2]);
    const pinned=rows[anchor][key];
    if(pinned!=null){
      ctx.fillStyle='#ffe08c';
      ctx.fillRect(pinX-4,y(pinned)-4,8,8);
    }
  }
  if(key==='offset' && ppm!=null) line(pad,y(base),w-right,y(base+elapsed*ppm/1e6),'#d9e2eb',1.5,[6,5]);
  const breaks=new Set(jumps);
  if(key==='offset'){
    for(const i of jumps) line(x(i-1),y(rows[i-1].offset),x(i),y(rows[i].offset),'#f2cc86',1.4,[2,4]);
  }
  ctx.setLineDash([]);
  ctx.lineWidth=key==='offset'?2.5:1.8;
  ctx.strokeStyle=styles[key];
  ctx.beginPath();
  for(let i=0;i<rows.length;i++){
    const v=rows[i][key];
    if(v==null) continue;
    if(!i || rows[i-1][key]==null || (key==='offset' && breaks.has(i))) ctx.moveTo(x(i),y(v));
    else ctx.lineTo(x(i),y(v));
  }
  ctx.stroke();
  ctx.fillStyle=styles[key];
  for(let i=0;i<rows.length;i++){
    if(rows[i][key]!=null && (rows.length<40 || (rows[i-1]?.[key]==null && rows[i+1]?.[key]==null))){
      ctx.beginPath();ctx.arc(x(i),y(rows[i][key]),2.7,0,2*Math.PI);ctx.fill();
    }
  }
  const current=rows[selected][key];
  line(x(selected),8,x(selected),end,'#d9e8ef',1,[2,3]);
  if(current!=null){
    ctx.beginPath();
    ctx.arc(x(selected),y(current),4.8,0,2*Math.PI);
    ctx.fill();ctx.setLineDash([]);ctx.lineWidth=1.6;ctx.strokeStyle='#fff';ctx.stroke();
  }
}

let frame=0;
function redraw(){
  cancelAnimationFrame(frame);
  frame=requestAnimationFrame(()=>{
    if(!result?.rows.length) return;
    draw('primary','offset');
    draw('secondary',metric);
  });
}

function comparison() {
  const active=anchor!==null;
  $('pin').setAttribute('aria-pressed',String(active));
  show('pin',active?'Unpin #'+(anchor+1):'Pin reading');
  if(!active){
    show('compare',result.rows.length>1?'Pin a reading, then choose another on the graph or slider to compare.':'Select at least two readings to compare.');
    return;
  }
  const change=interval(result,anchor,selected);
  if(!change){
    show('compare','Pinned at '+stamp(result.rows[anchor].time)+'. Choose another reading to compare.');
    return;
  }
  const {first,last,elapsed,offset,rtt,temp,flagged}=change;
  const span=elapsed<1000 ? elapsed+' ms' : elapsed<60000 ? fmt(elapsed/1000)+' s' :
    elapsed<3600000 ? fmt(elapsed/60000)+' min' : fmt(elapsed/3600000)+' h';
  const parts=['#'+(first+1)+' → #'+(last+1)+' in '+span,'Offset change '+fmt(offset,6,true)+' ms'];
  if(rtt!==null) parts.push('Delay change '+fmt(rtt,6,true)+' ms');
  if(temp!==null) parts.push('Temp change '+fmt(temp,3,true)+' °C');
  if(flagged) parts.push('Includes a possible clock jump');
  show('compare',parts.join(' · '));
}

function inspect(i){
  selected=i;
  const row=result.rows[i];
  $('reading').value=i;
  show('index',i+1);
  $('when').dateTime=new Date(row.time).toISOString();
  show('when',stamp(row.time));
  show('device','Offset '+fmt(row.offset,6,true)+' ms');
  show('network','Delay '+(row.rtt===null?'—':fmt(row.rtt,6)+' ms'));
  show('thermal','Temp '+(row.temp===null?'—':fmt(row.temp)+' °C'));
  $('reading').setAttribute('aria-valuetext',['when','device','network','thermal'].map(k=>$(k).textContent).join(', '));
  comparison();
  redraw();
}

function chooseMetric(key){
  metric=key;
  for(const m of ['rtt','temp']) $(m).setAttribute('aria-pressed',m===key?'true':'false');
  $('plot').classList.toggle('temp', key==='temp');
  show('lowerTitle',key==='temp'?'TEMPERATURE · °C':'ROUND-TRIP DELAY · ms');
  redraw();
}

function filter(){
  const jump=$('jump').valueAsNumber, delay=$('limit').value===''?null:$('limit').valueAsNumber;
  const invalid=!(jump>0) || $('limit').validity.badInput || (delay!=null && !(delay>=0));
  result=analyze(invalid ? [] : data,{hours:+$('window').value||null,jump,delay,lastSegment});
  const {rows,jumps,ppm,day,removed,cropped}=result;
  const n=rows.length, last=rows.at(-1);
  anchor=null;
  marks=landmarks(rows);
  $('step').disabled=marks.step===null;
  $('pin').disabled=n<2;
  $('slowest').disabled=marks.slowest===null;
  $('save').disabled=!n;
  $('plot').hidden=!n;
  $('notice').hidden=!jumps.length && n>1 && !cropped;
  $('segment').hidden=!(jumps.length || cropped);
  show('segment',cropped?'Show all segments':'Use readings after last jump');
  show('message',invalid?'Use a positive jump threshold and a non-negative delay limit.':
    !n?'No readings meet these filters. Reset the limits or select a wider window.':
    n===1?'Only one reading remains. Use at least two readings for a trend.':
    jumps.length?jumps.length+' possible clock jump'+(jumps.length===1?'':'s')+'. The last was at '+stamp(rows[jumps.at(-1)].time)+'. Trend paused.':
    cropped+' earlier readings set aside because of a possible jump.');
  show('dates',n?(n>1?stamp(rows[0].time).replace(' UTC','')+' → ':'')+stamp(last.time):'No selection');
  show('day',day==null?'—':fmt(day,4,true)+' s');
  show('direction',day==null?'No trend':day>0?'Gaining time':day<0?'Losing time':'Stable trend');
  show('ppm',ppm==null?'—':fmt(ppm,3,true));
  show('offset',n?fmt(last.offset,2,true)+' ms':'—');
  show('sign',!n?'No reading':last.offset>0?'Ahead of reference':last.offset<0?'Behind reference':'Matches reference');
  show('count',n.toLocaleString('en-CA'));
  show('removed',invalid?'Check limits':(removed+cropped)+' of '+data.length+' excluded');
  $('legend').hidden=ppm==null;
  if(!n){show('plain','Select a log and a window with readings.');return;}
  const duration=last.time-rows[0].time;
  const trend=ppm==null?'Choose a reading on the graph or move the slider to inspect its offset.':
    'Over '+fmt(duration/3600000,2)+' h the clock '+(day===0?'held a flat trend.':(day>0?'gained ':'lost ')+
    fmt(Math.abs(day)*1000,3)+' ms per day on the fitted line.');
  show('plain',trend+(n===2?' Two readings only.':duration<86400000?' Short windows can exaggerate network noise.':' System clock corrections can affect this rate.'));
  $('reading').max=n-1;
  $('secondary').hidden=!rows.some(r=>r.temp!=null || r.rtt!=null);
  $('lowerTitle').parentElement.hidden=$('secondary').hidden;
  for(const m of ['temp','rtt']) $(m).disabled=!rows.some(r=>r[m]!=null);
  if($(metric).disabled) chooseMetric($('rtt').disabled&&!$('temp').disabled?'temp':'rtt');
  inspect(n-1);
}

function reset(){
  $('jump').value=limits.jumpMs;
  $('limit').value='';
  $('window').value='0';
  lastSegment=false;
  chooseMetric('rtt');
  filter();
}
function load(rows,label,kind){
  data=rows;
  $('error').hidden=true;
  show('kind',kind);
  show('name',label);
  reset();
}
function sample(i){
  loadId++;
  const preset=presets[i];
  $('examples').value=i;
  load(simulate(preset),preset.name,'Simulation · hourly');
}
async function openLog(file){
  const ticket=++loadId;
  try{
    if(!file || file.size>limits.bytes) throw Error('Choose one CSV under '+limits.bytes/1048576+' MiB.');
    const text=await file.text();
    if(ticket!==loadId) return;
    const rows=parseCSV(text);
    $('examples').value='';
    load(rows,file.name,'Local CSV · '+(rows[0].reference||'Reference unspecified'));
  }catch(error){
    if(ticket!==loadId) return;
    show('error','CSV not loaded. '+error.message+' The previous dataset is still displayed.');
    $('error').hidden=false;
  }
}

for(const [i,preset] of presets.entries()) $('examples').add(new Option(preset.name,i));
const prompt=new Option('Choose an example','');prompt.disabled=true;$('examples').add(prompt);
$('examples').onchange=e=>sample(+e.target.value);
$('file').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file) openLog(file);};
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('over');};
$('drop').ondragleave=()=>$('drop').classList.remove('over');
$('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('over');openLog(e.dataTransfer.files.length===1 && e.dataTransfer.files[0]);};
for(const id of ['limit','jump','window']) $(id).oninput=()=>{lastSegment=false;filter();};
$('segment').onclick=()=>{lastSegment=!lastSegment;filter();};
$('reset').onclick=reset;
$('pin').onclick=()=>{
  anchor=anchor===null?selected:null;
  inspect(selected);
};
$('step').onclick=()=>{
  anchor=marks.step-1;
  inspect(marks.step);
};
$('slowest').onclick=()=>{
  chooseMetric('rtt');
  inspect(marks.slowest);
};
$('reading').oninput=e=>inspect(+e.target.value);
for(const m of ['rtt','temp']) $(m).onclick=()=>chooseMetric(m);
for(const canvas of [$('primary'),$('secondary')]){
  function locate(e){
    const {rows}=result;
    if(!rows.length) return;
    const rect=canvas.getBoundingClientRect();
    const ratio=(e.clientX-rect.left-pad)/(rect.width-pad-right);
    const target=rows[0].time+(rows.at(-1).time-rows[0].time)*ratio;
    let low=0, high=rows.length-1;
    while(low<high){
      const mid=(low+high)>>1;
      if(rows[mid].time<target) low=mid+1;
      else high=mid;
    }
    if(low && target-rows[low-1].time<rows[low].time-target) low--;
    if(low!==selected) inspect(low);
  }
  canvas.onpointerdown=locate;
  canvas.onpointermove=e=>{if(e.buttons===1) locate(e);};
}
$('save').onclick=()=>{
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([toCSV(result.rows)],{type:'text/csv;charset=utf-8'}));
  link.download='clock-drift-'+(data[0].reference==='Simulated'?'simulation':'readings')+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
};
show('limits','Up to '+limits.rows.toLocaleString('en-CA')+' readings and '+limits.bytes/1048576+' MiB.');
new ResizeObserver(redraw).observe($('chart'));
sample(0);
