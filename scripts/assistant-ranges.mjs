// Refreshes lib/assistant-ranges.mjs: the addresses from which ChatGPT and Claude call MCP servers, as both companies publish them.
// Run: node scripts/assistant-ranges.mjs. An address that is missing here only falls back to the ordinary limit.
import fs from "node:fs";
const v4=/^\d+\.\d+\.\d+\.\d+\/\d+$/;
const o=await (await fetch("https://openai.com/chatgpt-connectors.json")).json(),chatgpt=o.prefixes.map(p=>p.ipv4Prefix).filter(p=>v4.test(p||""));
const md=await (await fetch("https://platform.claude.com/docs/en/api/ip-addresses.md")).text(),part=md.slice(md.indexOf("## Outbound IP addresses"),md.indexOf("## Inbound IP addresses"));
const claude=[...(part.match(/### IPv4\s+```[^\n]*\n([\s\S]*?)```/)?.[1]||"").trim().split(/\s+/)].filter(p=>v4.test(p));
if(chatgpt.length<10||!claude.length)throw new Error("The published lists look different; nothing written");
fs.writeFileSync(new URL("../lib/assistant-ranges.mjs",import.meta.url),`// Written by scripts/assistant-ranges.mjs. OpenAI list of ${o.creationTime.slice(0,10)}.\nexport const RANGES=${JSON.stringify({claude,chatgpt})};\n`);
console.log("claude",claude.join(" "),"| chatgpt",chatgpt.length);
