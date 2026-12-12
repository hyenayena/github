import {tmpdir} from 'node:os';
import path from 'node:path';
import type {ModulePlugin} from '../../../src/api.js';
import {createCommand} from './commands.js';
import {createHttpClient, type HttpClient} from './deps/http.js';
import {runGit} from './git.js';
import {noopLog} from './log.js';

const plugin: ModulePlugin = host => {
	const log = host.log ?? noopLog;
	let http: HttpClient | undefined;
	return [
		createCommand({
			...(host.credentials && {credentials: host.credentials}),
			log,
			http: () => (http ??= createHttpClient()),
			git: runGit,
			// Bodies come from the workplace, stages or the temp dir, never from yena's data (every module's).
			files: {roots: ['/workplace', '/stage', tmpdir()], denied: [path.dirname(host.dataDir)]},
		}),
	];
};

export default plugin;
