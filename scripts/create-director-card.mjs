import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [sillyTavernRoot, cardJsonPath] = process.argv.slice(2);
if (!sillyTavernRoot || !cardJsonPath) throw new Error('Usage: node create-director-card.mjs <SillyTavern root> <card json>');

const parserUrl = pathToFileURL(path.join(sillyTavernRoot, 'src', 'character-card-parser.js')).href;
const { write } = await import(parserUrl);
const baseAvatar = path.join(sillyTavernRoot, 'public', 'img', 'ai4.png');
const targetDirectory = path.join(sillyTavernRoot, 'data', 'default-user', 'characters');
const targetPath = path.join(targetDirectory, 'GALGAME Director.png');
const [avatarBuffer, cardText] = await Promise.all([readFile(baseAvatar), readFile(cardJsonPath, 'utf8')]);

await mkdir(targetDirectory, { recursive: true });
await writeFile(targetPath, write(avatarBuffer, JSON.stringify(JSON.parse(cardText))));
console.log(targetPath);
