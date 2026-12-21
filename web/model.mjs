import {limits} from './config.mjs';

export function simulate({hours, ppm, step}) {
  const start = Date.UTC(2026, 10, 1);
  return Array.from({length:hours+1}, (_,i)=>{
    const phase = Math.PI*i/12;
    const round = x=>Number(x.toFixed(3));
    const rtt = 20 + 5*Math.sin(phase) + 7*Math.cos(4*i) + (i%39===25 ? 86 : 0);
    return {time:start+i*3600000, offset:round(6 + ppm*i*3.6 + 13*Math.sin(phase) + 4*Math.cos(4*i) + (step!=null && i>=step ? 280 : 0)),
      rtt:round(rtt), temp:round(38+6*Math.cos(phase)+Math.sin(2*i)), reference:'Simulated'};
  });
}

// RFC-style double quotes in single-line CSV fields. Reject multiline fields.
function split(line, number) {
  const input = ',' + line, result = [];
  const field = /,(?:[ \t]*"((?:[^"]|"")*)"[ \t]*|([^",]*))(?=,|$)/gy;
  while(field.lastIndex < input.length) {
    const match = field.exec(input);
    if (!match) throw Error('Check quotes on line '+number+'. Use one record per line.');
    result.push((match[1] ?? match[2]).replaceAll('""','"').trim());
  }
  return result;
}

export function parseCSV(text, max=limits.rows) {
  const lines=text.replace(/^\uFEFF/,'').trim().split(/\r\n?|\n/);
  const columns=split(lines.shift(),1).map(s=>s.toLowerCase());
  for(const k of ['timestamp','offset_ms']) if(!columns.includes(k)) throw Error('Include timestamp and offset_ms in the header.');
  if(new Set(columns).size!==columns.length) throw Error('Each header needs a distinct name.');
  const rows=[], seen=new Set();
  for(let i=0;i<lines.length;i++){
    if(!lines[i].trim()) continue;
    const num=i+2;
    const fail=msg=>{ throw Error('Line '+num+' — '+msg); };
    const cells=split(lines[i],num);
    if(cells.length!==columns.length) fail('Column count differs from the header.');
    const value=name=>cells[columns.indexOf(name)]||'';
    const number=(name,required=false)=>{
      const raw=value(name);
      if (!required && !raw) return null;
      if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)||!Number.isFinite(+raw)||Math.abs(+raw)>1e15)
        fail('Check '+name+'. Use a decimal number without units.');
      return Number(raw);
    };
    const stamp=value('timestamp');
    const time=Date.parse(stamp);
    if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(stamp) ||
      !Number.isFinite(time) || new Date(stamp.slice(0,10)).toISOString().slice(0,10)!==stamp.slice(0,10))
      fail('Use a real ISO timestamp with seconds and a zone, such as 2026-11-01T00:00:00Z.');
    if(seen.has(time)) fail('Repeated timestamp. Use one reading per millisecond.');
    seen.add(time);
    const offset=number('offset_ms',true), temp=number('temperature_c'), rtt=number('rtt_ms');
    if(rtt!==null && rtt<0) fail('Round-trip delay cannot be negative.');
    const reference=value('reference');
    if(reference && !/^[a-zA-Z0-9][a-zA-Z0-9._ :+-]{0,99}$/.test(reference)) fail('Use a short reference name beginning with a letter or number.');
    if(rows.length && rows[0].reference!==reference) fail('Use a separate log for each reference.');
    rows.push({time,offset,temp,rtt,reference});
    if(rows.length>max) throw Error('This file exceeds '+max+' readings. Select a smaller interval.');
  }
  if(!rows.length) throw Error('The file has no readings yet.');
  return rows.sort((a,b)=>a.time-b.time);
}

export function toCSV(rows) {
  return ['timestamp,offset_ms,rtt_ms,temperature_c,reference',...rows.map(r=>
    [new Date(r.time).toISOString(),r.offset,r.rtt,r.temp,r.reference].join(','))].join('\r\n')+'\r\n';
}

export function analyze(data,{jump=limits.jumpMs, delay=null, hours=null, lastSegment=false}={}) {
  const cutoff=!data.length || hours==null ? -Infinity : data.at(-1).time-hours*3600000;
  let rows=data.filter(r=>r.time>=cutoff && (delay==null || (r.rtt!==null && r.rtt<=delay)));
  const removed=data.length-rows.length;
  const jumps=[];
  for(let i=1;i<rows.length;i++) if(Math.abs(rows[i].offset-rows[i-1].offset)>=jump) jumps.push(i);
  const cropped=lastSegment && jumps.length ? jumps.at(-1) : 0;
  rows=rows.slice(cropped);
  const result={rows,jumps:cropped?[]:jumps,removed,cropped,ppm:null};
  if(rows.length<2 || result.jumps.length) return result;
  const start=rows[0].time;
  let mx=0,my=0,xx=0,xy=0;
  // Centred incremental linear regression. Input units are ms / ms.
  rows.forEach(({time,offset},i)=>{
    const x=time-start, dx=x-mx;
    mx+=dx/(i+1);
    my+=(offset-my)/(i+1);
    xx+=dx*(x-mx);
    xy+=dx*(offset-my);
  });
  const slope=xy/xx;
  return {...result,ppm:slope*1e6,day:slope*86400,base:my-slope*mx};
}

// Indices refer to the visible samples. Keep the first occurrence on a tie.
export function landmarks(rows) {
  let step=null, slowest=null;
  for (let i=0;i<rows.length;i++){
    if(rows[i].rtt!=null && (slowest===null || rows[i].rtt>rows[slowest].rtt)) slowest=i;
    if(i && (step===null || Math.abs(rows[i].offset-rows[i-1].offset)>
      Math.abs(rows[step].offset-rows[step-1].offset))) step=i;
  }
  return {step,slowest};
}

export function interval({rows,jumps},a,b) {
  const first=Math.min(a,b), last=Math.max(a,b);
  const start=rows[first], end=rows[last];
  if(!start || !end || a===b) return null;
  const delta=key=>start[key]==null || end[key]==null ? null : end[key]-start[key];
  return {
    first,last,elapsed:end.time-start.time,
    offset:delta('offset'),rtt:delta('rtt'),temp:delta('temp'),
    flagged:jumps.some(index=>index>first && index<=last)
  };
}
