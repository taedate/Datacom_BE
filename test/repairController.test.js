import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import * as records from '../service/repairRecord.js';
import * as warranty from '../service/repairWarranty.js';

const original={caseId:'PC-100',cusFirstName:'ลูกค้า',cusLastName:'',cusPhone:'0812345678',caseInstitution:'หน่วยงาน',brokenSymptom:'เปิดไม่ติด',caseType:'ซ่อมคอมพิวเตอร์',caseStatus:'รับเครื่องแล้ว',caseBrand:'ยี่ห้อ',caseModel:'รุ่น',caseSN:'SN-1',caseEquipment:'เครื่องพร้อมสาย',caseDurableArticles:'',repairDetails:JSON.stringify([{description:'ตรวจเครื่อง',cost:0,price:100}]),repairCost:'0.00',repairPrice:'100.00',datePickUp:'21-11-2569',dateBeforePicUp:null,dateComplete:null,dateDelivered:null,staffName:'ผู้รับ',refSentRepairId:null,updated_at:new Date('2026-11-21T03:00:00Z')};
async function setup(){
 const state={rows:[structuredClone(original)],queries:[],commits:0,rollbacks:0,releases:0,failWrite:false,lockAvailable:true};let before;
 const connection={async beginTransaction(){before=structuredClone(state.rows);},async commit(){state.commits++;},async rollback(){if(before)state.rows=structuredClone(before);state.rollbacks++;},release(){state.releases++;},async query(sql,params=[]){
  const text=sql.replace(/\s+/g,' ').trim();state.queries.push({sql:text,params:structuredClone(params)});
  if(text.includes('GET_LOCK'))return [[{acquired:state.lockAvailable?1:0}]];
  if(text.includes('RELEASE_LOCK'))return [[{released:1}]];
  if(text.startsWith('SELECT caseId FROM caseRepair WHERE caseId REGEXP'))return [[...state.rows].filter(row=>new RegExp(params[0]).test(row.caseId)).sort((a,b)=>Number(b.caseId.split('-')[1])-Number(a.caseId.split('-')[1])).slice(0,1)];
  if(text.startsWith('SELECT caseId, caseSN, caseStatus, dateDelivered'))return [structuredClone(state.rows.filter(row=>warranty.normalizeRepairSerial(row.caseSN)===params[0]))];
  if(text.startsWith('SELECT caseId, datePickUp, created_at FROM caseRepair'))return [structuredClone(state.rows.filter(row=>row.caseId===params[0]))];
  if(text.startsWith('SELECT * FROM caseRepair'))return [structuredClone(state.rows.filter(row=>row.caseId===params[0]))];
  if(text.startsWith('SELECT caseStatus, dateComplete FROM caseRepair'))return [structuredClone(state.rows.filter(row=>row.caseId===params[0]))];
  if(state.failWrite)throw new Error('write failed');
  if(text.startsWith('INSERT INTO caseRepair')){
   const fields=text.match(/caseRepair \(([^)]+)\)/)[1].split(',').map(value=>value.trim());let index=0;const row={updated_at:new Date(original.updated_at)};
   for(const field of fields)row[field]=field==='created_at'||field==='updated_at'||field.startsWith('statusDate')?new Date(original.updated_at):params[index++];
   assert.equal(index,params.length);assert.equal(state.rows.some(item=>item.caseId===row.caseId),false);state.rows.push(row);return [{affectedRows:1}];
  }
  if(text.startsWith('UPDATE caseRepair SET')){
   const row=state.rows.find(row=>row.caseId===params.at(-1));const fields=[...text.matchAll(/(\w+)\s*=\s*(?:COALESCE\(NULLIF\(\w+, ''\), )?\?/g)].map(match=>match[1]);
   assert.equal(fields.at(-1),'caseId');
   for(let i=0;i<fields.length-1;i++){
    const field=fields[i];
    if(field==='dateDelivered'&&text.includes('COALESCE(NULLIF(dateDelivered')&&row.dateDelivered)continue;
    row[field]=params[i];
   }
   row.updated_at=new Date(original.updated_at);return [{affectedRows:1}];
  }
  throw new Error('Unexpected query '+text);
 }};
 const context=vm.createContext({console:{error(){}},Buffer});
 const db=new vm.SyntheticModule(['default'],function(){this.setExport('default',{query:connection.query,pool:{async getConnection(){return connection;}}});},{context});
 const recordModule=new vm.SyntheticModule(Object.keys(records),function(){for(const [key,value]of Object.entries(records))this.setExport(key,value);},{context});
 const audit=new vm.SyntheticModule(['makeAuditSnapshot'],function(){this.setExport('makeAuditSnapshot',(_type,row)=>row?structuredClone(row):null);},{context});
 const warrantyModule=new vm.SyntheticModule(Object.keys(warranty),function(){for(const [key,value] of Object.entries(warranty))this.setExport(key,value);},{context});
 const module=new vm.SourceTextModule(await readFile(new URL('../controller/repairController.js',import.meta.url),'utf8'),{context});await module.link(specifier=>specifier.includes('database')?db:specifier.includes('repairRecord')?recordModule:specifier.includes('repairWarranty')?warrantyModule:audit);await module.evaluate();
 async function call(name,body={},params={}){const res={statusCode:200,locals:{},headers:{},set(name,value){this.headers[name]=value;return this;},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};await module.namespace[name]({body,params,user:{userId:1}},res);return res;}
 return {state,call};
}

test('loading repair details returns the persisted items and a revision without modifying the record',async()=>{
 const {call,state}=await setup();const res=await call('getCaseDetail',{}, {id:'PC-100'});
 assert.equal(res.statusCode,200);assert.equal(res.body.data.repairItems[0].cost,0);assert.equal(res.body.revision,records.repairRevision(state.rows[0]));assert.equal(res.headers['Cache-Control'],'no-store');
});
test('legacy zero timestamps cannot prevent loading or printing a saved case',async()=>{
 const {call,state}=await setup();state.rows[0].updated_at=new Date(NaN);
 assert.equal((await call('getCaseDetail',{}, {id:'PC-100'})).statusCode,200);
 assert.equal((await call('prepareCasePrint',{caseId:'PC-100'})).statusCode,200);
});
test('updating a missing case cannot report a successful save',async()=>{
 const {call,state}=await setup();const res=await call('updateCase',{caseId:'PC-MISSING',cusFirstName:'หาย'});
 assert.equal(res.statusCode,404);assert.equal(state.queries.some(query=>query.sql.startsWith('UPDATE')),false);assert.deepEqual(state.rows,[original]);
});
test('partial updates preserve existing repair details, device data and prices',async()=>{
 const {call,state}=await setup();const res=await call('updateCase',{caseId:'PC-100',cusFirstName:'แก้ชื่อ',expected_revision:records.repairRevision(state.rows[0])});
 assert.equal(res.statusCode,200);assert.equal(state.rows[0].cusFirstName,'แก้ชื่อ');assert.equal(state.rows[0].repairDetails,original.repairDetails);assert.equal(state.rows[0].caseSN,'SN-1');assert.equal(state.rows[0].repairPrice,100);assert.equal(state.rows[0].repairCost,0);assert.equal(res.body.data.caseId,'PC-100');assert.equal(state.commits,1);
});
test('same-second edits from another user are rejected without overwriting data',async()=>{
 const {call,state}=await setup();const stale=records.repairRevision(state.rows[0]);state.rows[0].repairDetails='ผู้ใช้อื่นบันทึกแล้ว';
 const res=await call('updateCase',{caseId:'PC-100',expected_revision:stale,repairDetails:'ข้อมูลเก่า'});
 assert.equal(res.statusCode,409);assert.equal(state.rows[0].repairDetails,'ผู้ใช้อื่นบันทึกแล้ว');assert.equal(state.queries.some(query=>query.sql.startsWith('UPDATE')),false);
});
test('failed database writes roll back and preserve the previous record',async()=>{
 const {call,state}=await setup();state.failWrite=true;const res=await call('updateCase',{caseId:'PC-100',cusFirstName:'แก้ชื่อ'});assert.equal(res.statusCode,500);assert.deepEqual(state.rows,[original]);assert.equal(state.rollbacks,1);
});
test('new cases receive distinct IDs under the creation lock and never replace existing records',async()=>{
 const {call,state}=await setup();const body={...original,caseId:undefined};delete body.updated_at;
 const first=await call('createCase',body),second=await call('createCase',body);assert.equal(first.body.caseId,'PC-101');assert.equal(second.body.caseId,'PC-102');assert.deepEqual(state.rows[0],original);assert.equal(state.queries.filter(query=>query.sql.includes('GET_LOCK')).length,2);assert.equal(state.queries.filter(query=>query.sql.includes('RELEASE_LOCK')).length,2);assert.equal(first.body.data.cusLastName,'');
});
test('printing reads only confirmed persisted data and cannot delete or update a repair',async()=>{
 const {call,state}=await setup();const before=structuredClone(state.rows);const res=await call('prepareCasePrint',{caseId:'PC-100',expected_revision:records.repairRevision(state.rows[0])});
 assert.equal(res.statusCode,200);assert.equal(res.body.data.repairItems[0].description,'ตรวจเครื่อง');assert.deepEqual(state.rows,before);assert.ok(state.queries.every(query=>query.sql.startsWith('SELECT')));
});
test('printing missing or stale records is blocked before producing a printable response',async()=>{
 const {call,state}=await setup();assert.equal((await call('prepareCasePrint',{caseId:'missing'})).statusCode,404);
 assert.equal((await call('prepareCasePrint',{caseId:'PC-100',expected_revision:'old'})).statusCode,409);assert.deepEqual(state.rows,[original]);
});
test('invalid or oversized inputs cannot silently truncate saved data',async()=>{
 const {call,state}=await setup();for(const change of [{cusFirstName:''},{repairItems:'invalid'},{brokenSymptom:'x'.repeat(256)},{repairDetails:'ก'.repeat(22000)}])assert.equal((await call('updateCase',{caseId:'PC-100',...change})).statusCode,400);
 assert.deepEqual(state.rows,[original]);
});

test('both repair update paths record a return date without recording a repair completion', async () => {
 for (const action of ['updateCase', 'updateCaseStatus']) {
  const { call, state } = await setup();
  const res = await call(action, { caseId: 'PC-100', caseStatus: 'คืนเครื่อง' });
  assert.equal(res.statusCode, 200);
  assert.equal(state.rows[0].caseStatus, 'คืนเครื่อง');
  assert.match(state.rows[0].dateDelivered, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(state.rows[0].dateComplete, null);
  assert.ok(state.queries.some(query => query.sql.includes('statusDateDelivered=NOW()')));
 }
});

test('returning equipment through the status menu preserves existing dates and is safe to retry', async () => {
 const { call, state } = await setup();
 state.rows[0].dateDelivered = '2026-12-07';
 state.rows[0].dateComplete = '2026-12-06';
 const change = { caseId: 'PC-100', caseStatus: 'คืนเครื่อง' };
 assert.equal((await call('updateCaseStatus', change)).statusCode, 200);
 assert.equal((await call('updateCaseStatus', change)).statusCode, 200);
 assert.equal(state.rows[0].dateDelivered, '2026-12-07');
 assert.equal(state.rows[0].dateComplete, '2026-12-06');
 assert.equal(state.queries.filter(query => query.sql.startsWith('UPDATE')).length, 1);
});

test('the delivery status menu fills only the delivery date and keeps existing dates', async () => {
 for (const [dateComplete, dateDelivered] of [[null, null], ['2026-12-06', null], ['2026-12-06', '2026-12-07']]) {
  const { call, state } = await setup();
  Object.assign(state.rows[0], { dateComplete, dateDelivered });
  const change = { caseId: 'PC-100', caseStatus: 'ส่งมอบ' };
  assert.equal((await call('updateCaseStatus', change)).statusCode, 200);
  assert.equal(state.rows[0].caseStatus, 'ส่งมอบ');
  assert.equal(state.rows[0].dateComplete, dateComplete);
  assert.equal(state.rows[0].dateDelivered, dateDelivered || records.getRepairDateInBangkok());
  assert.equal((await call('updateCaseStatus', change)).statusCode, 200);
  assert.equal(state.queries.filter(query => query.sql.startsWith('UPDATE')).length, 1);
 }
});

test('warranty lookup normalizes S/N, uses the newest paid repair, and includes a clamped month-end expiry', async () => {
 const { call, state } = await setup();
 const completed = { ...original, caseStatus: 'ส่งมอบ', dateComplete: '2026-08-29', dateDelivered: '31-08-2569' };
 state.rows = [
  completed,
  { ...completed, caseId: 'PC-101', caseStatus: 'คืนเครื่อง', dateDelivered: '2026-10-01' },
  { ...completed, caseId: 'PC-102', warrantySourceCaseId: completed.caseId, dateDelivered: '2026-10-15' },
  { ...completed, caseId: 'PC-103', caseSN: 'SN-10', dateDelivered: '2026-10-20' },
  { ...completed, caseId: 'PC-099', dateDelivered: null, dateComplete: '2026-08-28' },
 ];
 const result = await call('checkRepairWarranty', { caseSN: ' sn-1 ', datePickUp: '30/11/2569' });
 assert.deepEqual(result.body.data, { sourceCaseId: 'PC-100', startsOn: '2026-08-31', expiresOn: '2026-11-30' });
 assert.equal((await call('checkRepairWarranty', { caseSN: 'SN-1', datePickUp: '2026-12-01' })).body.data, null);
 assert.equal((await call('checkRepairWarranty', { caseSN: 'SN-1', datePickUp: '2026-08-29' })).body.data.sourceCaseId, 'PC-099');
 assert.equal((await call('checkRepairWarranty', { caseSN: 'SN-1', datePickUp: '31-11-2569' })).statusCode, 400);
});

test('regular intake stays available and warranty intake is revalidated, stored, and returned for printing', async () => {
 const { call, state } = await setup();
 Object.assign(state.rows[0], { caseStatus: 'ซ่อมเสร็จ', dateComplete: '2026-08-31' });
 const body = { ...original, datePickUp: '2026-11-30' };
 const regular = await call('createCase', body);
 assert.equal(regular.body.data.warrantySourceCaseId, null);
 const expired = await call('createCase', { ...body, datePickUp: '2026-12-01', warrantySourceCaseId: 'PC-100' });
 assert.equal(expired.statusCode, 409);
 const accepted = await call('createCase', { ...body, warrantySourceCaseId: 'PC-100' });
 assert.equal(accepted.body.data.warrantySourceCaseId, 'PC-100');
 assert.equal((await call('getCaseDetail', {}, { id: accepted.body.caseId })).body.data.warrantySourceCaseId, 'PC-100');
 assert.equal((await call('prepareCasePrint', { caseId: accepted.body.caseId })).body.data.warrantySourceCaseId, 'PC-100');
 assert.equal((await call('updateCase', { caseId: accepted.body.caseId, caseSN: 'OTHER' })).statusCode, 409);
});

test('existing repairs can switch both receipt types without using themselves or a later repair as coverage', async () => {
 const { call, state } = await setup();
 const current = { ...original, caseStatus: 'ส่งมอบ', dateDelivered: '2026-11-21', created_at: new Date('2026-11-21T03:00:00Z') };
 const earlier = { ...current, caseId: 'PC-099', dateDelivered: '2026-10-01', created_at: new Date('2026-09-29T05:00:00Z') };
 const later = { ...current, caseId: 'PC-101', created_at: new Date('2026-11-21T06:00:00Z') };
 state.rows = [current, earlier, later];

 const check = await call('checkRepairWarranty', { caseId: current.caseId, caseSN: current.caseSN });
 assert.equal(check.body.data.sourceCaseId, earlier.caseId);
 for (const source of [current, later]) {
  const rejected = await call('updateCase', { caseId: current.caseId, warrantySourceCaseId: source.caseId });
  assert.equal(rejected.body.code, 'WARRANTY_UNAVAILABLE');
 }

 const initialRevision = records.repairRevision(current);
 const changed = await call('updateCase', { caseId: current.caseId, warrantySourceCaseId: earlier.caseId, expected_revision: initialRevision });
 assert.equal(changed.body.data.warrantySourceCaseId, earlier.caseId);
 assert.notEqual(changed.body.revision, initialRevision);
 assert.equal((await call('updateCase', { caseId: current.caseId, warrantySourceCaseId: null, expected_revision: initialRevision })).statusCode, 409);
 assert.equal((await call('updateCase', { caseId: current.caseId, staffName: 'เจ้าหน้าที่' })).body.data.warrantySourceCaseId, earlier.caseId);
 assert.equal((await call('prepareCasePrint', { caseId: current.caseId })).body.data.warrantySourceCaseId, earlier.caseId);

 const cleared = await call('updateCase', { caseId: current.caseId, warrantySourceCaseId: null });
 assert.equal(cleared.body.data.warrantySourceCaseId, null);
 assert.equal((await call('prepareCasePrint', { caseId: current.caseId })).body.data.warrantySourceCaseId, null);
 assert.equal(state.rows[0].caseStatus, 'ส่งมอบ');
});

test('an eligible warranty draft copies intake details without exposing the previous repair work', async () => {
 const { call, state } = await setup();
 Object.assign(state.rows[0], { caseStatus: 'ส่งมอบ', dateDelivered: '2026-11-25', caseType: 'อื่นๆ', caseTypeDetail: 'จอภาพ' });
 const query = { sourceCaseId: 'PC-100', datePickUp: '09-12-2569' };
 const draft = await call('getWarrantyRepairDraft', query);
 assert.equal(draft.statusCode, 200);
 assert.equal(draft.body.warranty.sourceCaseId, 'PC-100');
 assert.equal(draft.body.data.cusFirstName, original.cusFirstName);
 assert.equal(draft.body.data.caseSN, original.caseSN);
 assert.equal(draft.body.data.caseEquipment, original.caseEquipment);
 assert.equal(draft.body.data.caseTypeDetail, 'จอภาพ');
 for (const field of ['caseId', 'brokenSymptom', 'repairDetails', 'repairCost', 'repairPrice', 'datePickUp', 'dateDelivered', 'staffName']) {
  assert.equal(Object.hasOwn(draft.body.data, field), false);
 }
 assert.equal((await call('getWarrantyRepairDraft', { ...query, datePickUp: '26-02-2570' })).statusCode, 409);
 assert.equal((await call('getWarrantyRepairDraft', { ...query, sourceCaseId: 'MISSING' })).statusCode, 409);
 assert.ok(state.queries.every(query => query.sql.startsWith('SELECT')));
});

test('new Other repairs require a device description and keep their category and receipt data', async () => {
 const { call, state } = await setup();
 const body = { ...original, caseType: 'อื่นๆ' };
 for (const caseTypeDetail of [undefined, '', '   ']) {
  const rejected = await call('createCase', { ...body, caseTypeDetail });
  assert.equal(rejected.statusCode, 400);
 }
 assert.equal(state.rows.length, 1);

 const created = await call('createCase', { ...body, caseTypeDetail: '  จอภาพ  ' });
 assert.equal(created.body.caseId, 'OT-001');
 assert.equal(created.body.data.caseType, 'อื่นๆ');
 assert.equal(created.body.data.caseTypeDetail, 'จอภาพ');
 assert.equal((await call('prepareCasePrint', { caseId: 'OT-001' })).body.data.caseTypeDetail, 'จอภาพ');
 assert.equal((await call('updateCase', { caseId: 'OT-001', caseTypeDetail: '' })).statusCode, 400);
 assert.equal((await call('updateCase', { caseId: 'OT-001', caseType: 'UPS' })).body.data.caseTypeDetail, '');
});

test('legacy Other repairs can still be edited and accept a later device description', async () => {
 const { call, state } = await setup();
 state.rows[0].caseType = 'อื่นๆ';
 assert.equal((await call('updateCase', { caseId: 'PC-100', staffName: 'ผู้ตรวจสอบ' })).statusCode, 200);
 const updated = await call('updateCase', { caseId: 'PC-100', caseTypeDetail: 'เครื่องสแกนบาร์โค้ด' });
 assert.equal(updated.body.data.caseTypeDetail, 'เครื่องสแกนบาร์โค้ด');
});
