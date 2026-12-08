#!/usr/bin/env node
import { runCli } from '../learn/src/forma-agent/cli.js';

process.exitCode = runCli(process.argv.slice(2));
