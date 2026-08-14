import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const sillyTavernRoot = path.resolve(process.argv[2] ?? '');
if (!sillyTavernRoot) throw new Error('SillyTavern root path is required.');

const requireFromSillyTavern = createRequire(path.join(sillyTavernRoot, 'package.json'));
const YAML = requireFromSillyTavern('yaml');
const configPath = path.join(sillyTavernRoot, 'config.yaml');
const config = YAML.parse(await readFile(configPath, 'utf8'));

config.listen = true;
config.whitelistMode = true;
config.whitelist = [...new Set([
    ...(Array.isArray(config.whitelist) ? config.whitelist : []),
    '::1',
    '127.0.0.1',
    '192.168.0.0/16',
])];

config.privateAddressWhitelist ??= {};
config.privateAddressWhitelist.enabled = true;
config.privateAddressWhitelist.allowedRanges = [...new Set([
    ...(Array.isArray(config.privateAddressWhitelist.allowedRanges) ? config.privateAddressWhitelist.allowedRanges : []),
    '127.0.0.0/8',
    '::1/128',
])];

await writeFile(configPath, YAML.stringify(config, { lineWidth: 0 }), 'utf8');
console.log('[GALGAME] SillyTavern 局域网配置已就绪。');
