// Team rosters and league-wide position pools are independently verified snapshots.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const rosterTools = require('./roster-tools.cjs');
const { main: refreshTeams, serialize } = require('./refresh-rosters.cjs');

const leagues = [
  { sport: 'NFL', id: 'nfl', refresh: 'refresh-position-pools', check: 'eligibility-check' },
  { sport: 'NBA', id: 'nba', refresh: 'refresh-nba-position-pools', check: 'nba-position-check' }
];
const reportPath = 'assets/roster-refresh-status.json';
const archivePath = 'assets/roster-snapshots';

function run(file) {
  const child = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.signal) throw Error(file + ' was interrupted by ' + child.signal);
  return child.status === 0;
}

function setVersion(html, file, source) {
  const version = createHash('sha256').update(source).digest('hex').slice(0, 12);
  return html.replace(new RegExp(file.replace('.', '\\.') + '\\?v=[^"]+'), file + '?v=' + version);
}

async function main() {
  const prior = rosterTools.loadData();
  const originalArchives = new Set(fs.readdirSync(archivePath, { recursive: true }));
  const originalIndex = fs.readFileSync(archivePath + '/index.json');
  const priorPools = new Map(leagues.map(({ id }) => [id, [
    [id + '-position-data.js', fs.readFileSync(id + '-position-data.js')],
    ['assets/' + id + '-position-status.json', fs.readFileSync('assets/' + id + '-position-status.json')]
  ]]));
  const priorHtml = fs.readFileSync('index.html', 'utf8');
  await refreshTeams();
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const retained = new Map();
  report.positionPools = {};

  for (const league of leagues) {
    const refreshed = run('scripts/' + league.refresh + '.cjs');
    const valid = refreshed && run(league.check + '.cjs');
    if (valid) continue;
    const reason = refreshed ? 'New position pools failed validation' : 'Position refresh did not complete';
    retained.set(league, reason);
    for (const [file, bytes] of priorPools.get(league.id)) fs.writeFileSync(file, bytes);
    console.log('::warning::' + league.sport + ' retained its last verified position pools only. ' + reason + '.');
  }

  // Position metadata describes the final published pool, not the latest attempted source.
  const staged = rosterTools.loadData();
  for (const league of leagues) {
    const status = JSON.parse(fs.readFileSync('assets/' + league.id + '-position-status.json','utf8'));
    report.positionPools[league.sport] = {
      status: retained.has(league) ? 'retained' : 'verified',
      verified: status.verified,
      checkedAt: status.checkedAt,
      ...(retained.has(league) ? {reason: retained.get(league)} : {})
    };
  }

  // Discard intermediate archives, then write only the previously published and final
  // candidate snapshots. A retained pool never acquires an unearned verification date.
  for (const file of fs.readdirSync(archivePath, { recursive: true })) {
    if (file.endsWith('.json') && !originalArchives.has(file)) fs.unlinkSync(archivePath + '/' + file);
  }
  fs.writeFileSync(archivePath + '/index.json', originalIndex);
  rosterTools.archiveData(prior);
  rosterTools.archiveData(staged);
  const source = serialize(staged, report);
  fs.writeFileSync('weekly-rosters.js', source);
  let html = setVersion(priorHtml, 'weekly-rosters.js', source);
  for (const league of leagues) {
    const file = league.id + '-position-data.js';
    html = setVersion(html, file, fs.readFileSync(file));
  }
  fs.writeFileSync('index.html', html);
  rosterTools.writeJSON(reportPath, report);

  const refreshed = leagues.filter(league => !retained.has(league)).map(league => league.sport);
  const held = [...retained.keys()].map(league => league.sport);
  const result = 'Publish candidate: ' + report.verified + ' teams verified, ' + report.retained
    + ' retained. Position pools refreshed: ' + refreshed.join(', ') + '.'
    + (held.length ? ' Position pools kept at their last verified version: ' + held.join(', ') + '.' : '');
  console.log(result);
  const summary = ['### Weekly roster freshness', result, ...leagues.map(({sport,id})=>{
    const teams=report.teams.filter(team=>team.sport===sport);
    const status=JSON.parse(fs.readFileSync('assets/'+id+'-position-status.json','utf8'));
    return '- '+sport+': '+teams.filter(team=>team.status==='verified').length+'/'+teams.length+
      ' teams verified; position pools '+report.positionPools[sport].status+' (last verified '+status.verified+').';
  }), ...report.teams.filter(team=>team.status==='retained').map(team=>'- Retained: '+team.team+' — '+(team.reason||'Source could not be verified'))].join('\n');
  if(report.retained) console.log('::warning::'+report.retained+' teams retained previous data — see run summary.');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n' + summary + '\n');
}

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
