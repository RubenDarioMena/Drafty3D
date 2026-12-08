#!/usr/bin/env node
import { serveMcp } from '../learn/src/forma-agent/mcp.js';

await serveMcp({ log: process.env.FORMA_AGENT_LOG });
