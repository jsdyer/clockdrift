import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, parseCSV, simulate, toCSV, landmarks, interval} from '../web/model.mjs';
import {presets} from '../web/config.mjs';
const header='timestamp,offset_ms\n';
const readings=parseCSV(header+'2026-01-01T00:00:00Z,5\n2026-01-01T12:00:00Z,48.2\n2026-01-02T00:00:00Z,91.4');
test('one ppm equals 86.4 ms/day and a negative trend loses time',()=>{
  const fit=analyze(readings);
  assert.ok(Math.abs(fit.ppm-1)<1e-12);
  assert.ok(Math.abs(fit.day-.0864)<1e-12);
  assert.ok(Math.abs(fit.base-5)<1e-12);
  const opposite=analyze(readings.map(r=>({...r,offset:-r.offset})));
  assert.ok(Math.abs(opposite.ppm+1)<1e-12);
  assert.equal(analyze(readings.map(r=>({...r,offset:5}))).ppm,0);
});
test('regression uses real elapsed time for irregularly spaced measurements',()=>{
  const rows=[0,10,50,1700,1800].map(t=>({time:1e12+t*1000,offset:t*.002}));
  assert.ok(Math.abs(analyze(rows).ppm-2)<1e-10);
  assert.equal(analyze(rows.slice(0,1)).ppm,null);
  assert.equal(analyze([]).ppm,null);
});
test('UTC normalization, reordering, BOM, quotes, missing values, unknown columns',()=>{
  const raw='\uFEFFoffset_ms,extra,timestamp,RTT_MS,temperature_c,reference\r\n' +
  '"2","a,b","2026-03-01T13:00:00-04:00",,,"My PC"\r\n'+
  '0,Some label,2026-03-01T15:00:00.004Z,10.3,-15,time.nrc.ca';
  assert.throws(()=>parseCSV(raw),/separate log/);
  const result=parseCSV(raw.replace('time.nrc.ca','My PC'));
  assert.equal(result[1].time,Date.parse('2026-03-01T17:00:00Z'));
  assert.equal(result[1].temp,null);assert.equal(result[0].temp,-15);
  assert.equal(result[0].offset,0);assert.equal(result[0].rtt,10.3);
  assert.equal(analyze(result,{delay:15}).rows.length,1);
  assert.deepEqual(parseCSV(toCSV(result)),result);
});
test('bad input fails as a whole',()=>{
  for(const input of ['test','','offset_ms,timestamp,timestamp',header,
    header+'2026-01-01T00:00:00,2',header+'2026-02-29T00:00:00Z,2',
    header+'2026-01-01T00:00:00Z,',header+'2026-01-01T00:00:00Z,NaN',
    header+'2026-01-01T00:00:00Z,Infinity',header+'2026-01-01T00:00:00Z,"3',
    header+'2026-01-01T00:00:00Z,2\n2026-01-01T01:00:00+01:00,3',
    'timestamp,offset_ms,rtt_ms\n2026-01-01T00:00:00Z,2,-3',
    'timestamp,offset_ms,reference\n2026-01-01T00:00:00Z,2,=1+2'])
    assert.throws(()=>parseCSV(input));
  assert.throws(()=>parseCSV(toCSV(readings),2),/exceeds/);
});
test('jump pauses the fit and the last segment starts at the corrected reading',()=>{
  const rows=simulate(presets[1]);
  const full=analyze(rows);
  assert.deepEqual(full.jumps,[42]);assert.equal(full.ppm,null);
  const after=analyze(rows,{lastSegment:true});
  assert.equal(after.rows[0],rows[42]);assert.ok(after.ppm<0);
  assert.equal(after.cropped,42);
  assert.equal(analyze(rows,{hours:24}).rows.length,25);
  assert.ok(analyze(rows,{jump:500}).ppm!=null);
});
test('expand beyond the original presets without changing the importer',()=>{
  const more=simulate({hours:432,ppm:0.1,step:null});
  assert.equal(more.length,433);
  assert.deepEqual(parseCSV(toCSV(more)),more);
  assert.ok(analyze(more,{delay:40}).removed>0);
});
test('pin comparison uses actual elapsed time, chronological order and both values',()=>{
  const data=analyze([
    {time:1000,offset:-10,rtt:2,temp:25},
    {time:1200,offset:100,rtt:6,temp:24},
    {time:1450,offset:90,rtt:null,temp:23}
  ]);
  assert.deepEqual(interval(data,2,0),{
    first:0,last:2,elapsed:450,offset:100,rtt:null,temp:-2,flagged:true
  });
  assert.equal(interval(data,0,1).rtt,4);
  assert.equal(interval(data,1,2).flagged,false);
  assert.equal(interval(data,1,1),null);
});
test('landmarks honour the earliest tie, filters, missing values and short logs',()=>{
  const data=[{time:0,offset:0,rtt:null},{time:1,offset:-3,rtt:7},{time:3,offset:0,rtt:7}];
  assert.deepEqual(landmarks(data),{step:1,slowest:1});
  assert.deepEqual(landmarks(analyze(data,{delay:7}).rows),{step:1,slowest:0});
  assert.deepEqual(landmarks(data.slice(0,1)),{step:null,slowest:null});
  assert.deepEqual(landmarks(analyze([],{hours:6}).rows),{step:null,slowest:null});
});
