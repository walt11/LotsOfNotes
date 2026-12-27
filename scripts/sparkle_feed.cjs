'use strict';
const crypto = require('node:crypto');
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');

// Sparkle signs both the exact archive bytes and the XML preceding the trailer.
// Reuse the existing update key so old and new clients trust the same publisher.
module.exports = function signedFeed({item,bundle,minimum,notes},archive,key) {
  const sign = bytes => crypto.sign(null,bytes,key).toString('base64');
  if (!/^\d+\.\d+\.\d+$/.test(item.version) || !Number.isSafeInteger(item.build) ||
      item.build <= 0 || !archive.length || archive.length !== item.size)
    throw Error('Invalid update metadata');
  const xml = Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
  <channel>
    <title>Lots of Notes</title>
    <sparkle:bundleIdentifier>${escape(bundle)}</sparkle:bundleIdentifier>
    <item>
      <title>${item.version}</title>
      <pubDate>${new Date().toUTCString()}</pubDate>
      <sparkle:version>${item.build}</sparkle:version>
      <sparkle:shortVersionString>${item.version}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${escape(minimum)}</sparkle:minimumSystemVersion>
      <sparkle:hardwareRequirements>arm64</sparkle:hardwareRequirements>
      <description sparkle:format="plain-text">${escape(notes)}</description>
      <enclosure url="${escape(item.url)}" length="${archive.length}" type="application/octet-stream" sparkle:edSignature="${sign(archive)}"/>
    </item>
  </channel>
</rss>`);
  return Buffer.concat([xml,Buffer.from(`<!-- sparkle-signatures:
edSignature: ${sign(xml)}
length: ${xml.length}
-->`)]);
};
