const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),T=require('./scripts/roster-tools.cjs');
const data=T.loadData(),policy=JSON.parse(fs.readFileSync('assets/nfl-position-policy.json'));
assert(data.NFL_POSITION_PLAYERS?.length);const players=data.NFL_POSITION_PLAYERS,groups=['QB','RB','WR','TE','LT','RT','LG','RG','C','IDL','DE','ILB','EDGE','CB','S'];
assert.equal(new Set(players.map(p=>p.id)).size,players.length);
for(const p of players){assert(p.positions.every(g=>groups.includes(g)));assert(data.NFL_POSITION_KNOWN_IDS[p.team].includes(p.id));assert(data.NFL_POSITION_HEADSHOTS[p.id]?.url&&data.NFL_POSITION_HEADSHOTS[p.id]?.source);}
const exceptions=[...policy.offensePolicy.approvedPlayerExceptions,...policy.defensePolicy.approvedPlayerExceptions,...(policy.offensiveLinePolicy.approvedPlayerExceptions||[])];
const unavailable=new Set(data.NFL_POSITION_INFO.unavailableApprovedExceptions||[]);
if(unavailable.size){
  assert.equal(data.NFL_POSITION_INFO.mode,'weekly-statistics');
  assert.equal(new Set(data.NFL_POSITION_INFO.teamSources.filter(team=>team.activeCount>=45).map(team=>team.team)).size,32,'All NFL active tables must be verified before an approved exception can be marked unavailable');
  for(const name of unavailable){
    assert(exceptions.some(e=>e.name===name&&!e.releaseSource),'Unexpected unavailable exception '+name);
    const retained=data.ROSTER_REFRESH_STATUS?.positionPools?.NFL;
    if(retained?.status==='retained'){assert.equal(retained.verified,data.NFL_POSITION_INFO.verified);assert.equal(retained.checkedAt,data.NFL_POSITION_INFO.checkedAt);}
    else assert(!Object.values(data.ROSTERS).flat().some(p=>T.normalize(p.name)===T.normalize(name)),'Active player cannot be marked unavailable: '+name);
  }
}
for(const e of exceptions)assert(players.some(p=>T.normalize(p.name)===T.normalize(e.name))||unavailable.has(e.name),'Missing approved exception '+e.name);
if(data.NFL_POSITION_INFO.mode==='approved-reviewed-snapshot')for(const [g,n]of Object.entries({QB:41,RB:72,WR:97,TE:48,IDL:62,DE:59,ILB:65,EDGE:67,CB:81,S:72}))assert.equal(T.filtered(players,g).length,n,g);
const bootSource=fs.readFileSync('nba-tests.cjs','utf8').split('const b=boot();')[0].replace('confirm:()=>true,console','btoa,atob,confirm:()=>true,console');
const boot=vm.runInNewContext(bootSource+';boot',{require,__dirname:process.cwd(),console,btoa,atob,URL});
const b=boot();assert(!b.e('position').children.some(p=>p.value==='ST'));
b.run('selectRankingMode("positions")');assert.deepEqual(Array.from(b.run('selectablePositions("NFL",true)')),groups);
assert(!b.e('position').children.some(p=>['ST','DL','LB','DB','OL','ALL'].includes(p.value)));
for(const pos of groups){b.e('position').value=pos;b.run('selectTeam();start()');assert(b.run('state.players.length')>0);b.run('choose("left")');const n=b.run('state.comparisons');b.run('undo()');assert.equal(b.run('state.comparisons'),n-1);}
b.run('selectRankingMode("teams")');assert(!b.e('position').children.some(p=>p.value==='ST'));assert(b.run('rosterFor("Baltimore Ravens").some(p=>p.position==="ST")'));
console.log('PASS approved pools, named exceptions, injured portraits, unique identities, 15 league categories, sorting/undo and Special Teams removal');

(async()=>{const original=T.get;try{T.get=async()=>'<table><tr><td><a href="/players/partial/">Partial Page</a></td><td>1</td><td>1</td><td>13</td></tr></table>';await assert.rejects(()=>require('./scripts/refresh-position-pools.cjs').passingStats(),/Fresh official statistics page unavailable/);console.log('PASS stale partial stat tables are rejected before publishing');}finally{T.get=original;}})().catch(e=>{console.error(e);process.exitCode=1;});

const O=require('./scripts/ol-pools.cjs');
for(const g of ['LT','RT','LG','RG','C']){const pool=T.filtered(players,g);assert(pool.length>0&&pool.length<=40,g+' hard cap');const minimum=data.NFL_POSITION_INFO.offensiveLine.minimumOffensiveSnaps[g];assert(minimum>=25&&minimum%25===0);assert.equal(data.NFL_POSITION_INFO.offensiveLine.caps[g],40);}
const tied=[...Array.from({length:10},(_,i)=>({offensiveSnaps:300+i})),...Array.from({length:41},()=>({offensiveSnaps:100}))];const selected=O.chooseMinimum(tied,40);assert.equal(selected.minimum,125);assert.equal(selected.players.length,10);assert.equal(O.role('LT'),'LT');assert.equal(O.role('RT'),'RT');assert.equal(O.role('LG'),'LG');assert.equal(O.role('RG'),'RG');assert.equal(O.role('C'),'C');
console.log('PASS five separate line roles, 40-player caps, offensive-snap minimums, and no arbitrary tie breaking');

const index=JSON.parse(fs.readFileSync('assets/roster-snapshots/index.json')),legacyKey=Object.keys(index.snapshots).find(k=>k.startsWith('NFL.NFL.OL.'));assert(legacyKey);const snapshot=JSON.parse(fs.readFileSync(index.snapshots[legacyKey].path));const oldPlayers=T.filtered(snapshot.players,'OL'),old={team:'NFL League',pos:'OL',players:oldPlayers,sorted:[...oldPlayers].reverse(),done:true,stack:[],history:[],comparisons:0};
const legacyStorage=new Map([['fan-favorites-sport','NFL'],['nfl-sorter-ranking-mode','positions'],['nfl-sorter-league-position','OL'],['nfl-position-sorter-v1:OL',JSON.stringify(old)]]),legacy=boot(legacyStorage);
assert.equal(legacy.run('state.players.length'),oldPlayers.length);assert(legacy.e('position').children.some(o=>o.value==='OL'&&o.text==='Previous OL ranking'));assert(legacy.e('latest-roster').hidden);
legacy.e('position').value='LT';legacy.run('selectTeam();start()');assert(legacy.run('state.players.length')<=40);assert.deepEqual(Array.from(legacy.run('parseSavedState(read("nfl-position-sorter-v1:OL")).sorted.map(p=>p.id)')),old.sorted.map(p=>p.id));
console.log('PASS previous combined OL rankings remain accessible and separate from new left/right groups');

// Injury exceptions reserve capacity; statistical ties remain together.
{const rows=[...Array.from({length:38},(_,i)=>({offensiveSnaps:200+i})),{offensiveSnaps:100},{offensiveSnaps:100},...Array.from({length:3},()=>({offensiveSnaps:0,approvedException:true}))];const chosen=O.chooseMinimum(rows,40);assert.equal(chosen.minimum,225);assert.equal(chosen.players.filter(p=>p.approvedException).length,3);assert(chosen.players.length<=40);}
