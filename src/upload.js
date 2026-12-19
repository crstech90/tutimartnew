// Product photo upload: saved in the backend/uploads folder on the server.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { fail } = require('./util');

const UPLOAD_DIR = path.join(__dirname, '../uploads');
const parse = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } }).single('image');

// Check the real file content, not the file name.
function imageType(b) {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function save(file) {
  const type = imageType(file.buffer);
  if (!type) fail('Upload a JPG, PNG or WEBP photo');
  const name = `${crypto.randomUUID()}.${type}`;
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOAD_DIR, name), file.buffer);
  return `/uploads/${name}`;
}

module.exports = { parse, save, UPLOAD_DIR };
