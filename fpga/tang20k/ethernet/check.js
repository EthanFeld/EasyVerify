'use strict';
const assert=require('node:assert/strict');
const {crc32}=require('node:zlib');

// Regenerate the challenge from the host request alone.
function frames(token) {
  assert(Number.isInteger(token) && token>=0 && token<256,'expected one challenge byte');
  return [15+(token&31),64,1514].map((length,packet)=>{
    const bytes=Buffer.alloc(Math.max(length,60));
    bytes.set([2,0,0,0,0,1,2,0,0,0,2,token,0x88,0xb5]);
    for (let i=14;i<length;i++) bytes[i]=i^token^packet^((i>>>8)<<2);
    return bytes;
  });
}

function expected(token) {
  const [first,,recovery]=frames(token);
  const reply=Buffer.alloc(16);
  reply.write('EVE');
  reply[3]=token;
  reply[4]=0x9f;
  reply[5]=6;
  reply.writeUInt16LE(first.length,6);
  reply.writeUInt16LE(recovery.length,8);
  reply.writeUInt32LE(crc32(Buffer.concat([first,recovery])),10);
  reply[14]=6;
  reply[15]=reply.reduce((x,y)=>x^y,0);
  return reply;
}

function check(buffer,token) {
  const actual=Buffer.from(buffer);
  const reference=expected(token);
  assert.equal(actual.length,16,'truncated UART record');
  assert.equal(actual.reduce((x,y)=>x^y,0),0,'invalid UART XOR');
  assert.equal(actual.toString('hex'),reference.toString('hex'),'challenge response differs');
  return {token,first:actual.readUInt16LE(6),reason:actual[5],recovery:actual.readUInt16LE(8),
    crc32:actual.readUInt32LE(10).toString(16).padStart(8,'0'),invertedClocks:actual[14]};
}

module.exports={frames,expected,check};
if (require.main===module) {
  const [challenge,reply]=process.argv.slice(2);
  if (!/^[a-f0-9]{2}$/i.test(challenge) || !/^[a-f0-9]{32}$/i.test(reply))
    throw Error('Usage: node check.js CHALLENGE_HEX REPLY_HEX');
  console.log(check(Buffer.from(reply,'hex'),parseInt(challenge,16)));
}
