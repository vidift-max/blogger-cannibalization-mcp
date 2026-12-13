
import express from 'express';
import { parsePositiveBigIntId } from './route-ids.js';
import multer from 'multer';
import yauzl from 'yauzl';
import { pool, query } from './db.js';
import { countChangedSections } from './diff-count.js';

const MAX_ZIP = 50 * 1024 * 1024;
const MAX_TOTAL = 100 * 1024 * 1024;
const MAX_HTML = 5 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_ZIP,
    files: 1,
    fields: 0,
    parts: 1
  }
}).single('file');

function readZip(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, {
      lazyEntries: true,
      autoClose: true,
      decodeStrings: true,
      validateEntrySizes: true,
      strictFileNames: true
    }, (error, zip) => {
      if (error) return reject(new Error('ZIP inválido ou corrompido.'));

      const files = new Map();
      const names = new Set();
      let count = 0;
      let total = 0;
      let finished = false;

      function fail(message) {
        if (finished) return;
        finished = true;
        try { zip.close(); } catch {}
        reject(new Error(message));
      }

      zip.on('error', () => fail('Erro ao ler o ZIP.'));

      zip.on('end', () => {
        if (!finished) {
          finished = true;
          resolve(files);
        }
      });

      zip.on('entry', entry => {
        if (finished) return;

        count++;

        if (count > 1100) {
          return fail('O ZIP contém arquivos demais.');
        }

        const name = String(entry.fileName || '');

        if (
          !name ||
          name.includes('\\') ||
          name.startsWith('/') ||
          /^[a-zA-Z]:/.test(name) ||
          name.split('/').includes('..')
        ) {
          return fail('Caminho inválido dentro do ZIP.');
        }

        if (name.endsWith('/')) {
          zip.readEntry();
          return;
        }

        const lower = name.toLowerCase();

        if (names.has(lower)) {
          return fail('Existem arquivos duplicados no ZIP.');
        }

        names.add(lower);

        const mode =
          (entry.externalFileAttributes >>> 16) & 0o170000;

        if (mode === 0o120000) {
          return fail('Links simbólicos não são permitidos.');
        }

        const manifest = name === 'manifest.json';
        const article = /^artigos\/[^/]+\.html$/i.test(name);

        if (!manifest && !article) {
          return fail('Arquivo fora da estrutura esperada: ' + name);
        }

        const limit = manifest
          ? 2 * 1024 * 1024
          : MAX_HTML;

        if (
          !Number.isFinite(entry.uncompressedSize) ||
          entry.uncompressedSize > limit
        ) {
          return fail('Um arquivo ultrapassa o limite permitido.');
        }

        total += entry.uncompressedSize;

        if (total > MAX_TOTAL) {
          return fail('O ZIP descompactado ultrapassa 100 MB.');
        }

        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) {
            return fail('Não foi possível ler um arquivo interno.');
          }

          const chunks = [];
          let received = 0;

          stream.on('data', chunk => {
            received += chunk.length;

            if (received > limit) {
              stream.destroy();
              return fail('Arquivo interno maior que o permitido.');
            }

            chunks.push(chunk);
          });

          stream.on('error', () => {
            fail('Um arquivo interno está corrompido.');
          });

          stream.on('end', () => {
            if (finished) return;

            if (received !== entry.uncompressedSize) {
              return fail('Tamanho de arquivo interno inválido.');
            }

            files.set(name, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });

      zip.readEntry();
    });
  });
}

function sameDate(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;

  return new Date(a).getTime() === new Date(b).getTime();
}

export function createZipImportRouter({
  currentUser,
  requireCsrf,
  audit
}) {
  const router = express.Router();

  function receiveZip(req, res, next) {
    upload(req, res, error => {
      if (error) {
        const tooLarge = error.code === 'LIMIT_FILE_SIZE';

        return res.status(tooLarge ? 413 : 400).json({
          error: tooLarge ? 'zip_too_large' : 'invalid_upload',
          message: tooLarge
            ? 'O ZIP ultrapassa 50 MB.'
            : 'Não foi possível receber o ZIP.'
        });
      }

      next();
    });
  }

  // ZIP correction import was retired in favor of reviewing each proposal in-platform.
  // Keep a clear response for stale clients; existing proposals and backups remain available.
  router.post(
    '/blogs/:blogId/import-corrections',
    currentUser,
    requireCsrf,
    (_req, res) => res.status(410).json({
      error: 'zip_import_removed',
      message: 'A importação ZIP foi descontinuada. Revise as correções individualmente na plataforma.'
    })
  );

  router.get(
    '/proposals/:id',
    currentUser,
    async (req, res, next) => {
      try {
        const proposalId = parsePositiveBigIntId(req.params.id);
        if (!proposalId) return res.status(400).json({ error: 'invalid_proposal_id' });
        const result = await query(
          `SELECT
             pb.id,
             pb.post_id,
             pb.status,
             pb.previous_html,
             pb.proposed_html,
             pb.change_count,
             pb.created_at,
             p.title,
             p.url
           FROM post_backups pb
           JOIN posts p ON p.id=pb.post_id
           JOIN editorial_selected_blogs selected
             ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
           WHERE pb.id=$1
             AND pb.user_id=$2
             AND p.user_id=$2`,
          [proposalId, req.user.id]
        );

        if (!result.rowCount) {
          return res.status(404).json({
            error: 'proposal_not_found'
          });
        }

        res.json({ proposal: result.rows[0] });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/proposals/:id/reject',
    currentUser,
    requireCsrf,
    async (req, res, next) => {
      try {
        const proposalId = parsePositiveBigIntId(req.params.id);
        if (!proposalId) return res.status(400).json({ error: 'invalid_proposal_id' });

        const result = await query(
          `UPDATE post_backups pb
           SET status='rejected'
           FROM posts p
           JOIN editorial_selected_blogs selected
             ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
           WHERE pb.post_id=p.id
             AND pb.id=$1
             AND pb.user_id=$2
             AND p.user_id=$2
             AND pb.status='pending'
           RETURNING pb.id,pb.status`,
          [proposalId, req.user.id]
        );

        if (!result.rowCount) {
          return res.status(404).json({
            error: 'pending_proposal_not_found'
          });
        }

        await audit(req.user.id, 'proposal_rejected', {
          proposalId: result.rows[0].id
        });

        res.json({
          ok: true,
          proposal: result.rows[0]
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
