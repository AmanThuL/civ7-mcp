import { loadConfig } from './config';
import { CdpTransport } from '../transport/cdp';
import { FireTunerTransport } from '../transport/tuner';

async function main() {
  const cfg = loadConfig();
  const cdp = new CdpTransport({ host: cfg.host, port: cfg.cdpPort });
  const tuner = new FireTunerTransport({ host: cfg.host, port: cfg.tunerPort });

  const [cdpStatus, tunerStatus] = await Promise.all([cdp.status(), tuner.status()]);
  await Promise.all([cdp.close(), tuner.close()]);

  const report = {
    configuredMode: cfg.transport,
    readOnly: cfg.readOnly,
    cdp: cdpStatus,
    tuner: tunerStatus,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!cdpStatus.connected && !tunerStatus.connected) {
    console.error(
      '\nNo Civ 7 debug endpoint reachable.\n' +
      '- Recommended (CDP port 9444, keeps achievements & async combat preview): launch Civ 7 with `UIDebugger 1` in AppOptions.txt:\n' +
      '  - macOS: ~/Library/Application Support/Civilization VII/AppOptions.txt\n' +
      '  - Windows: %LOCALAPPDATA%\\Firaxis Games\\Sid Meier\'s Civilization VII\\AppOptions.txt\n' +
      '- Alternative (FireTuner TCP port 4318): set `EnableTuner 1` in AppOptions.txt.',
    );
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
