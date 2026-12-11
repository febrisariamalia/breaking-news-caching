const Minio = require('minio');

const BUCKET = 'news-media';
const PC1_IP = process.env.PC1_IP;

if (!PC1_IP) {
  console.error('[S3-SYNC] Environment PC1_IP belum diisi!');
  process.exit(1);
}

const src = new Minio.Client({
  endPoint: PC1_IP, port: 9000, useSSL: false, accessKey: 'minioadmin', secretKey: 'minioadmin'
});
const dst = new Minio.Client({
  endPoint: process.env.MINIO_HOST || 'b_minio', port: 9000, useSSL: false, accessKey: 'minioadmin', secretKey: 'minioadmin'
});

const syncedEtags = new Map();

function listAll(client) {
  return new Promise((resolve, reject) => {
    const items = [];
    const stream = client.listObjectsV2(BUCKET, '', true);
    stream.on('data', (obj) => { if (obj && obj.name) items.push(obj); });
    stream.on('end', () => resolve(items));
    stream.on('error', reject);
  });
}

async function syncOnce() {
  const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });
  try {
    const dstExists = await dst.bucketExists(BUCKET);
    if (!dstExists) await dst.makeBucket(BUCKET);

    const srcExists = await src.bucketExists(BUCKET);
    if (!srcExists) {
      console.log(`[${ts}] [S3-SYNC] Menunggu bucket '${BUCKET}' di PC 1 (${PC1_IP}:9000)...`);
      return;
    }

    const objects = await listAll(src);
    let copied = 0;

    for (const obj of objects) {
      const key = `${obj.etag || obj.size}-${obj.lastModified || ''}`;
      if (syncedEtags.get(obj.name) === key) continue;

      const stream = await src.getObject(BUCKET, obj.name);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const buf = Buffer.concat(chunks);

      await dst.putObject(BUCKET, obj.name, buf);
      syncedEtags.set(obj.name, key);
      copied++;
      console.log(`[${ts}] [S3-SYNC] Tersalin ke PC 2: ${obj.name} (${buf.length} bytes)`);
    }

    if (copied === 0) {
      console.log(`[${ts}] [S3-SYNC] Sinkron (Total ${objects.length} file media aman di PC 2)`);
    }
  } catch (err) {
    console.log(`[${ts}] [S3-SYNC] PC 1 tidak terjangkau (${err.code || err.message}) — File lokal PC 2 tetap utuh (${syncedEtags.size} file).`);
  } finally {
    setTimeout(syncOnce, 5000);
  }
}

console.log(`[S3-SYNC] Memulai replikasi Object Storage S3 dari PC 1 (${PC1_IP}:9000) -> b_minio:9000`);
setTimeout(syncOnce, 3000);