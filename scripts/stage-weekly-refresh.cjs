// Stage league data as a unit: team rosters and position pools must agree.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const rosterTools = require('./roster-tools.cjs');
const { main: refreshTeams, serialize } = require('./refresh-rosters.cjs');

const leagues = [
  { sport: 'NFL', id: 'nfl', refresh: 'refresh-position-pools', check: 'eligibility-check',
    fields: ['TEAM_INFO', 'ROSTERS', 'HEADSHOTS'] },
  { sport: 'NBA', id: 'nba', refresh: 'refresh-nba-position-pools', check: 'nba-position-check',
    fields: ['NBA_TEAM_INFO', 'NBA_ROSTERS', 'NBA_HEADSHOTS'] }
];
const reportPath = 'assets/roster-refresh-status.json';
const archivePath = 'assets/roster-snapshots';

function run(file) {
  const child = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.signal) throw Error(file + ' was interrupted by ' + child.signal);
  return child.status === 0;
}

function restorePublication(data, prior, report, league, reason) {
  for (const field of league.fields) data[field] = prior[field];
  data.KNOWN_ROSTER_IDS[league.sport] = prior.KNOWN_ROSTER_IDS[league.sport];
  report.teams = report.teams.map(team => team.sport === league.sport
    ? { sport: team.sport, team: team.team, status: 'retained', reason } : team);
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

  for (const league of leagues) {
    const refreshed = run('scripts/' + league.refresh + '.cjs');
    const valid = refreshed && run(league.check + '.cjs');
    if (valid) continue;
    const reason = refreshed ? 'New position pools failed validation' : 'Position refresh did not complete';
    retained.set(league, reason);
    for (const [file, bytes] of priorPools.get(league.id)) fs.writeFileSync(file, bytes);
    console.log('::warning::' + league.sport + ' retained its last verified rosters and position pools. ' + reason + '.');
  }

  if (retained.size) {
    const staged = rosterTools.loadData();
    for (const [league, reason] of retained) restorePublication(staged, prior, report, league, reason);
    report.verified = report.teams.filter(team => team.status === 'verified').length;
    report.retained = report.teams.length - report.verified;
    assert(report.verified > 0, 'Neither league produced a publishable refresh');

    // Rebuild the archive index using only the old published and final candidate datasets.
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
      if (!retained.has(league)) {
        const file = league.id + '-position-data.js';
        html = setVersion(html, file, fs.readFileSync(file));
      }
    }
    fs.writeFileSync('index.html', html);
    rosterTools.writeJSON(reportPath, report);
  }

  const refreshed = leagues.filter(league => !retained.has(league)).map(league => league.sport);
  const held = [...retained.keys()].map(league => league.sport);
  const result = 'Publish candidate: ' + report.verified + ' teams verified, ' + report.retained
    + ' retained. Position pools refreshed: ' + refreshed.join(', ') + '.'
    + (held.length ? ' Leagues kept at their last verified version: ' + held.join(', ') + '.' : '');
  console.log(result);
  const summary = ['### Weekly roster freshness', result, ...leagues.map(({sport,id})=>{
    const teams=report.teams.filter(team=>team.sport===sport);
    const status=JSON.parse(fs.readFileSync('assets/'+id+'-position-status.json','utf8'));
    return '- '+sport+': '+teams.filter(team=>team.status==='verified').length+'/'+teams.length+
      ' teams verified; position pools checked '+(status.checkedAt||status.verified||'unknown');
  }), ...report.teams.filter(team=>team.status==='retained').map(team=>'- Retained: '+team.team+' — '+(team.reason||'Source could not be verified'))].join('\n');
  if(report.retained) console.log('::warning::'+report.retained+' teams retained previous data — see run summary.');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '\n' + summary + '\n');
}

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
