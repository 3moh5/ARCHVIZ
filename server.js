'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const ROOT = __dirname;
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const SHARES = path.join(DATA, 'shares');
const BLOBS = path.join(DATA, 'blobs');
const MAX_JSON = 240 * 1024 * 1024;
const MAX_BLOB = 160 * 1024 * 1024;

fs.mkdirSync(SHARES, { recursive: true });
fs.mkdirSync(BLOBS, { recursive: true });

const mime = {
  '.html':'text/html; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.svg':'image/svg+xml',
  '.png':'image/png',
  '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg',
  '.webp':'image/webp',
  '.ico':'image/x-icon',
  '.woff':'font/woff',
  '.woff2':'font/woff2',
  '.glb':'model/gltf-binary',
  '.gltf':'model/gltf+json',
  '.txt':'text/plain; charset=utf-8'
};

function send(res, status, data, type='application/json; charset=utf-8') {
  const body = Buffer.isBuffer(data)
    ? data
    : Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));

  res.writeHead(status, {
    'Content-Type':type,
    'Content-Length':body.length,
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff'
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('data', chunk => {
      if (settled) return;

      size += chunk.length;
      if (size > limit) {
        settled = true;
        chunks.length = 0;
        reject(Object.assign(new Error('Request too large'), { status: 413 }));
        // Keep the connection alive long enough for the handler to send 413.
        // Ignore the remaining body instead of destroying the socket.
        req.resume();
        return;
      }

      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });

    req.on('error', error => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });

    req.on('aborted', () => {
      if (!settled) {
        settled = true;
        reject(Object.assign(new Error('Request aborted'), { status: 400 }));
      }
    });
  });
}

function shareFile(id) {
  if (!/^[a-f0-9-]{30,40}$/i.test(id)) return null;
  return path.join(SHARES, id + '.json');
}

function blobFile(id) {
  if (!/^[a-f0-9-]{30,40}$/i.test(id)) return null;
  return path.join(BLOBS, id + '.bin');
}

function safeEqual(a,b) {
  const x=Buffer.from(String(a||''));
  const y=Buffer.from(String(b||''));
  return x.length===y.length && crypto.timingSafeEqual(x,y);
}

function validSnapshot(v) {
  return v &&
    typeof v==='object' &&
    v.units &&
    typeof v.units==='object' &&
    Array.isArray(v.places||[]) &&
    Array.isArray(v.addons||[]);
}

async function handler(req,res) {
  const url = new URL(req.url, 'http://localhost');

  if (req.method==='GET' && url.pathname==='/health') {
    return send(res,200,{ok:true,service:'ARCHVIZ'});
  }

  if (req.method==='POST' && url.pathname==='/api/blob') {
    try {
      const body=await readBody(req,MAX_BLOB);

      if (!body.length) {
        return send(res,400,{error:'empty blob'});
      }

      const id=crypto.randomUUID();

      fs.writeFileSync(
        path.join(BLOBS,id+'.bin'),
        body,
        {flag:'wx'}
      );

      fs.writeFileSync(
        path.join(BLOBS,id+'.json'),
        JSON.stringify({
          type:String(req.headers['content-type']||'application/octet-stream')
            .split(';')[0]
        }),
        {mode:0o600}
      );

      return send(res,201,{id});

    } catch(e) {
      return send(
        res,
        e.status||500,
        {error:e.status===413?'الملف أكبر من الحد المسموح':'تعذر حفظ الملف'}
      );
    }
  }

  // GET لاسترجاع الملف وHEAD للتحقق من وجوده دون تنزيل محتواه.
  if ((req.method==='GET' || req.method==='HEAD') && url.pathname.startsWith('/_blob/')) {
    let id;
    try {
      id=decodeURIComponent(url.pathname.slice(7));
    } catch {
      return send(res,400,'Invalid blob id','text/plain; charset=utf-8');
    }

    const file=blobFile(id);

    if (!file || !fs.existsSync(file)) {
      return send(res,404,'Not found','text/plain; charset=utf-8');
    }

    try {
      const stat=fs.statSync(file);
      let type='application/octet-stream';
      const meta=path.join(BLOBS,id+'.json');

      if (fs.existsSync(meta)) {
        type=JSON.parse(fs.readFileSync(meta,'utf8')).type||type;
      }

      if (req.method==='HEAD') {
        res.writeHead(200,{
          'Content-Type':type,
          'Content-Length':stat.size,
          'Cache-Control':'no-store',
          'X-Content-Type-Options':'nosniff'
        });
        return res.end();
      }

      const b=fs.readFileSync(file);
      return send(res,200,b,type);

    } catch {
      return send(res,500,'Blob read error','text/plain; charset=utf-8');
    }
  }

  if (req.method==='POST' && url.pathname==='/api/share') {
    return createShare(req,res,null);
  }

  if (url.pathname.startsWith('/api/share/')) {
    let id;
    try {
      id=decodeURIComponent(url.pathname.slice('/api/share/'.length));
    } catch {
      return send(res,400,{error:'invalid share id'});
    }

    const file=shareFile(id);

    if (!file) {
      return send(res,400,{error:'invalid share id'});
    }

    if (req.method==='GET') {
      if (!fs.existsSync(file)) {
        return send(res,404,{error:'الرابط غير موجود أو تم إلغاؤه'});
      }

      try {
        const data=JSON.parse(fs.readFileSync(file,'utf8'));
        return send(res,200,data.snapshot);

      } catch {
        return send(res,500,{error:'تعذر قراءة العرض'});
      }
    }

    if (req.method==='POST') {
      return createShare(req,res,id);
    }

    if (req.method==='DELETE') {
      if (!fs.existsSync(file)) {
        return send(res,404,{error:'share not found'});
      }

      try {
        const data=JSON.parse(fs.readFileSync(file,'utf8'));

        if (!safeEqual(req.headers['x-share-token'],data.token)) {
          return send(res,403,{error:'غير مصرح'});
        }

        fs.unlinkSync(file);
        return send(res,200,{ok:true});

      } catch {
        return send(res,500,{error:'تعذر إلغاء الرابط'});
      }
    }
  }

  if (req.method!=='GET' && req.method!=='HEAD') {
    return send(res,405,{error:'method not allowed'});
  }

  let pathname;
  try {
    pathname=decodeURIComponent(url.pathname);
  } catch {
    return send(res,400,'Bad path','text/plain; charset=utf-8');
  }

  if (pathname==='/' || pathname==='/index.html') {
    pathname='/index.html';
  }

  const target=path.resolve(ROOT,'.'+pathname);

  if (
    !target.startsWith(ROOT+path.sep) ||
    !fs.existsSync(target) ||
    !fs.statSync(target).isFile()
  ) {
    return send(res,404,'Not found','text/plain; charset=utf-8');
  }

  const ext=path.extname(target).toLowerCase();

  res.writeHead(200,{
    'Content-Type':mime[ext]||'application/octet-stream',
    'Cache-Control':ext==='.html'?'no-cache':'public, max-age=3600',
    'X-Content-Type-Options':'nosniff'
  });

  if (req.method==='HEAD') {
    return res.end();
  }

  fs.createReadStream(target).pipe(res);
}

async function createShare(req,res,id) {
  try {
    const body=await readBody(req,MAX_JSON);
    const snapshot=JSON.parse(body.toString('utf8'));

    if (!validSnapshot(snapshot)) {
      return send(res,400,{error:'بيانات المشروع غير مكتملة'});
    }

    let token, shareId=id;

    if (id) {
      const file=shareFile(id);

      if (!file || !fs.existsSync(file)) {
        return send(res,404,{error:'الرابط غير موجود'});
      }

      const current=JSON.parse(fs.readFileSync(file,'utf8'));
      token=current.token;

      if (!safeEqual(req.headers['x-share-token'],token)) {
        return send(res,403,{error:'لا تملك صلاحية تحديث هذا الرابط'});
      }

    } else {
      shareId=crypto.randomUUID();
      token=crypto.randomBytes(32).toString('hex');
    }

    const record={
      id:shareId,
      token,
      updatedAt:new Date().toISOString(),
      snapshot
    };

    const file=shareFile(shareId);
    const tmp=file+'.tmp';

    fs.writeFileSync(
      tmp,
      JSON.stringify(record),
      {mode:0o600}
    );

    fs.renameSync(tmp,file);

    return send(res,id?200:201,{
      ok:true,
      id:shareId,
      token:id?undefined:token
    });

  } catch(e) {
    return send(
      res,
      e.status||400,
      {error:e.status===413?'حجم بيانات العرض كبير جداً':'تعذر حفظ العرض'}
    );
  }
}

const server=http.createServer((req,res)=>{
  handler(req,res).catch(()=>{
    if (!res.headersSent) {
      send(res,500,{error:'server error'});
    } else {
      res.destroy();
    }
  });
});

server.listen(PORT,HOST,()=>{
  process.stdout.write(`ARCHVIZ listening on ${HOST}:${PORT}\n`);
});
