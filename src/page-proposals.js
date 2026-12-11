import express from 'express';
import { createProposalBackupIntegrityFields, verifyProposalBackupIntegrity } from './proposal-backup-integrity.js';
import { countChangedSections } from './diff-count.js';
import { compareProposalRemoteHtml } from './proposal-lifecycle.js';
import { parsePositiveBigIntId } from './route-ids.js';
import { proposeArticleCorrections, inspectAutomaticCorrectionCandidates } from './automatic-correction-rules.js';
import { validateLivePageIdentity } from './page-identity.js';
import { validatePageContentIdentity } from './page-content-identity.js';

export function createPageProposalsRouter({ pool, query, currentUser, requireCsrf, authForUser, getPage, updatePage, stripHtml, audit }) {
  const router = express.Router();
  function validatePagePayload(catalogPage, livePage) {
    const identity = validateLivePageIdentity(catalogPage, livePage);
    return identity.matches ? validatePageContentIdentity(catalogPage, livePage) : identity;
  }
  async function requirePageBackupSchema(res) {
    const ready = await query(
      "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE filename='015_page_proposal_backups.sql') AS ready"
    );
    if (ready.rows[0]?.ready === true) return true;
    res.status(503).json({
      error: 'page_proposal_migration_pending',
      message: 'A migration 015 de backups de páginas ainda precisa ser aplicada após conferir um backup recente do banco.'
    });
    return false;
  }

  router.get('/page-catalog', currentUser, async (req,res,next) => {
    try {
      const blogId=parsePositiveBigIntId(req.query.blogId);
      if(!blogId)return res.status(400).json({error:'invalid_blog_id'});
      const owned=await query('SELECT id FROM blogs WHERE id=$1 AND user_id=$2',[blogId,req.user.id]);
      if(!owned.rowCount)return res.status(404).json({error:'blog_not_found'});
      const result=await query(
        `SELECT id,title,url,content_html,updated_at,availability_status
         FROM pages p JOIN editorial_selected_blogs s ON s.user_id=p.user_id AND s.blog_id=p.blog_id WHERE p.user_id=$1 AND p.blog_id=$2
         ORDER BY title,id LIMIT 500`,[req.user.id,blogId]);
      res.setHeader('Cache-Control','no-store');
      return res.json({pages:result.rows});
    }catch(error){next(error);}
  });

  router.get('/page-proposals', currentUser, async (req,res,next) => {
    try {
      if(!await requirePageBackupSchema(res)) return;
      const blogId = req.query.blogId ? parsePositiveBigIntId(req.query.blogId) : null;
      if (req.query.blogId && !blogId) return res.status(400).json({error:'invalid_blog_id'});
      const values=[req.user.id];
      let filter='';
      if (blogId) { values.push(blogId); filter=' AND p.blog_id=$2'; }
      const result=await query(
        `SELECT pb.id,pb.page_id,pb.status,pb.change_count,pb.created_at,pb.applied_at,
                pb.previous_html,pb.proposed_html,pb.previous_html_sha256,pb.proposed_html_sha256,
                pb.integrity_version,p.title,p.url,p.blog_id
         FROM page_backups pb JOIN pages p ON p.id=pb.page_id
         WHERE pb.user_id=$1 AND p.user_id=$1 AND EXISTS (SELECT 1 FROM editorial_selected_blogs s WHERE s.user_id=p.user_id AND s.blog_id=p.blog_id)${filter}
         ORDER BY pb.id DESC LIMIT 100`, values);
      res.setHeader('Cache-Control','no-store');
      return res.json({proposals:result.rows});
    } catch(error){ next(error); }
  });

  // Busca o HTML publicado diretamente no Blogger e confere a identidade antes de exibi-lo.
  router.get('/pages/:pageId/original', currentUser, async(req,res,next)=>{
    try{
      const pageId=parsePositiveBigIntId(req.params.pageId);
      if(!pageId) return res.status(400).json({error:'invalid_page_id'});
      const result=await query(
        `SELECT p.id,p.title,p.url,p.blogger_page_id,p.content_html,p.availability_status,b.blogger_blog_id
         FROM pages p JOIN blogs b ON b.id=p.blog_id
         JOIN editorial_selected_blogs selected ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
         WHERE p.id=$1 AND p.user_id=$2 AND b.user_id=$2`,
        [pageId,req.user.id]);
      if(!result.rowCount) return res.status(404).json({error:'page_not_found'});
      const catalog=result.rows[0];
      if(catalog.availability_status!=='available')
        return res.status(409).json({error:catalog.availability_status==='content_mismatch'?'page_content_mismatch':'page_not_available',message:catalog.availability_status==='content_mismatch'?'A sincronização detectou HTML da página inicial associado a esta página estática. O conteúdo anterior do catálogo foi preservado e o editor permanece bloqueado.':'Sincronize esta página antes de carregar o HTML.'});
      const auth=await authForUser(req.user.id);
      const live=await getPage(auth,catalog.blogger_blog_id,catalog.blogger_page_id);
      const identity=validatePagePayload(catalog,live);
      if(!identity.matches) return res.status(409).json({
        error:identity.reason==='page_content_looks_like_homepage'?'page_content_mismatch':'page_identity_mismatch',
        reason:identity.reason,
        message:identity.message||'A identidade da página retornada pelo Blogger não corresponde ao catálogo sincronizado. O HTML não foi carregado. Atualize a sincronização e tente novamente.'
      });
      res.setHeader('Cache-Control','no-store');
      return res.json({
        ok:true,
        page:{id:String(catalog.id),title:live.title,url:live.url,updated:live.updated||null},
        html:live.content,
        cacheMatches:compareProposalRemoteHtml(live.content,catalog.content_html||'').matches,
        message:'Identidade confirmada pelo ID, título e URL diretamente no Blogger.'
      });
    }catch(error){next(error);}
  });

  // Geração local e somente de prévia: não cria backup nem escreve no Blogger.
  router.post('/pages/:pageId/generate', currentUser, requireCsrf, async(req,res,next)=>{
    try{
      const pageId=parsePositiveBigIntId(req.params.pageId);
      if(!pageId) return res.status(400).json({error:'invalid_page_id'});
      const result=await query(
        `SELECT p.id,p.title,p.url,p.blogger_page_id,p.content_html,p.availability_status,b.blogger_blog_id
         FROM pages p JOIN blogs b ON b.id=p.blog_id
         JOIN editorial_selected_blogs selected ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
         WHERE p.id=$1 AND p.user_id=$2 AND b.user_id=$2`,
        [pageId,req.user.id]);
      if(!result.rowCount) return res.status(404).json({error:'page_not_found'});
      const catalog=result.rows[0];
      if(catalog.availability_status!=='available')
        return res.status(409).json({error:catalog.availability_status==='content_mismatch'?'page_content_mismatch':'page_not_available',message:catalog.availability_status==='content_mismatch'?'A sincronização detectou HTML da página inicial associado a esta página estática. O conteúdo anterior do catálogo foi preservado e a geração automática foi bloqueada.':'Sincronize esta página antes de gerar uma proposta.'});
      const auth=await authForUser(req.user.id);
      const live=await getPage(auth,catalog.blogger_blog_id,catalog.blogger_page_id);
      const identity=validatePagePayload(catalog,live);
      if(!identity.matches) return res.status(409).json({
        error:identity.reason==='page_content_looks_like_homepage'?'page_content_mismatch':'page_identity_mismatch',
        reason:identity.reason,
        message:identity.message||'A identidade ou o conteúdo da página retornado pelo Blogger não corresponde ao catálogo sincronizado. Atualize a sincronização antes de gerar uma proposta.'
      });
      if(!compareProposalRemoteHtml(live.content,catalog.content_html||'').matches) return res.status(409).json({
        error:'page_sync_stale',
        message:'O HTML publicado difere do catálogo sincronizado. A análise automática foi bloqueada para não examinar nem propor alterações sobre uma versão desatualizada. Sincronize o blog e tente novamente.'
      });
      const sourceHtml=live.content;
      const generated=proposeArticleCorrections(sourceHtml);
      if(!generated.changed) return res.status(422).json({
        error:'no_safe_rule_match',
        message:'Nenhuma das regras automáticas conservadoras encontrou correspondência. O HTML permaneceu inalterado.',
        reason:generated.reason,
        diagnostics:inspectAutomaticCorrectionCandidates(sourceHtml).diagnostics
      });
      res.setHeader('Cache-Control','no-store');
      return res.json({
        ok:true,html:generated.html,changes:generated.changes,page:{id:String(catalog.id),title:live.title,url:live.url},
        rules:generated.rules,requiresReview:true,published:false,
        message:'Prévia gerada. Revise o HTML; nada foi salvo como proposta ou enviado ao Blogger.'
      });
    }catch(error){next(error);}
  });

  router.post('/pages/:pageId/proposals', currentUser, requireCsrf, async(req,res,next)=>{
    try{
      if(!await requirePageBackupSchema(res)) return;
      const pageId=parsePositiveBigIntId(req.params.pageId);
      const proposed=req.body?.html;
      if(!pageId) return res.status(400).json({error:'invalid_page_id'});
      if(typeof proposed!=='string'||!proposed.trim()||proposed.length>1000000)
        return res.status(400).json({error:'invalid_html',message:'O HTML precisa ter até 1 MB.'});
      const pageResult=await query(
        `SELECT p.*,b.blogger_blog_id FROM pages p JOIN blogs b ON b.id=p.blog_id
         JOIN editorial_selected_blogs selected ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
         WHERE p.id=$1 AND p.user_id=$2 AND b.user_id=$2 AND p.availability_status='available'`,
        [pageId,req.user.id]);
      if(!pageResult.rowCount) return res.status(404).json({error:'page_not_found_or_unavailable'});
      const page=pageResult.rows[0];
      const auth=await authForUser(req.user.id);
      const live=await getPage(auth,page.blogger_blog_id,page.blogger_page_id);
      const identity=validatePagePayload(page,live);
      if(!identity.matches) return res.status(409).json({
        error:identity.reason==='page_content_looks_like_homepage'?'page_content_mismatch':'page_identity_mismatch',
        reason:identity.reason,
        message:identity.message||'A identidade ou o conteúdo retornado pelo Blogger não corresponde à página selecionada. Nenhum backup ou proposta foi criado.'
      });
      const comparison=compareProposalRemoteHtml(live.content,page.content_html||'');
      if(!comparison.matches) return res.status(409).json({error:'page_sync_stale',message:'A página publicada difere do catálogo sincronizado. Sincronize o blog antes de criar a proposta.'});
      const changeCount=countChangedSections(live.content,proposed);
      if(!changeCount) return res.status(400).json({error:'no_changes_detected'});
      const integrity=createProposalBackupIntegrityFields(live.content,proposed);
      const saved=await query(
        `INSERT INTO page_backups(user_id,page_id,previous_html,proposed_html,change_count,
           previous_html_sha256,proposed_html_sha256,integrity_version,integrity_recorded_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,1,now())
         RETURNING id,page_id,status,change_count,created_at,previous_html_sha256,proposed_html_sha256`,
        [req.user.id,pageId,live.content,proposed,changeCount,integrity.previousHtmlSha256,integrity.proposedHtmlSha256]);
      await audit(req.user.id,'page_proposal_created',{proposalId:String(saved.rows[0].id),pageId:String(pageId),changeCount});
      return res.status(201).json({ok:true,proposal:saved.rows[0],message:'Backup SHA-256 e proposta criados. A página publicada não foi alterada.'});
    }catch(error){next(error);}
  });

  router.post('/page-proposals/:id/approve', currentUser, requireCsrf, async(req,res,next)=>{
    let row=null, claimed=false, remoteWriteStarted=false;
    try{
      if(!await requirePageBackupSchema(res)) return;
      const id=parsePositiveBigIntId(req.params.id);
      if(!id) return res.status(400).json({error:'invalid_proposal_id'});
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        const selected=await client.query(
          `SELECT pb.*,p.blogger_page_id,p.title,p.url,p.updated_at AS local_updated_at,b.blogger_blog_id
           FROM page_backups pb JOIN pages p ON p.id=pb.page_id JOIN blogs b ON b.id=p.blog_id
           JOIN editorial_selected_blogs selected ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
           WHERE pb.id=$1 AND pb.user_id=$2 AND p.user_id=$2 AND b.user_id=$2
           FOR UPDATE OF pb,p`,[id,req.user.id]);
        if(!selected.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'page_proposal_not_found'});}
        row=selected.rows[0];
        if(row.status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'page_proposal_not_pending',status:row.status});}
        const integrity=verifyProposalBackupIntegrity(row);
        if(!integrity.valid){await client.query('ROLLBACK');return res.status(409).json({error:'page_backup_integrity_invalid',message:'Integridade SHA-256 inválida. Nenhuma alteração foi enviada.'});}
        const claim=await client.query(`UPDATE page_backups SET status='applying' WHERE id=$1 AND user_id=$2 AND status='pending' RETURNING id`,[id,req.user.id]);
        if(!claim.rowCount){await client.query('ROLLBACK');return res.status(409).json({error:'page_proposal_not_pending'});}
        claimed=true; await client.query('COMMIT');
      }finally{client.release();}

      const auth=await authForUser(req.user.id);
      const live=await getPage(auth,row.blogger_blog_id,row.blogger_page_id);
      const payloadIdentity=validatePagePayload({
        blogger_page_id:row.blogger_page_id,title:row.title,url:row.url
      },live);
      if(!payloadIdentity.matches){
        await query(`UPDATE page_backups SET status='pending' WHERE id=$1 AND user_id=$2 AND status='applying'`,[id,req.user.id]);claimed=false;
        return res.status(409).json({error:'page_content_mismatch',reason:payloadIdentity.reason,message:payloadIdentity.message||'A identidade ou o conteúdo da página mudou. Publicação bloqueada.'});
      }
      const same=compareProposalRemoteHtml(live?.content,row.previous_html);
      const timestampChanged=row.local_updated_at&&live?.updated&&new Date(row.local_updated_at).getTime()!==new Date(live.updated).getTime();
      if(!same.matches||timestampChanged){
        await query(`UPDATE page_backups SET status='pending' WHERE id=$1 AND user_id=$2 AND status='applying'`,[id,req.user.id]);claimed=false;
        return res.status(same.reason==='content_unavailable'?502:409).json({error:'blogger_page_changed',message:'A página publicada mudou desde o backup. Nenhuma alteração foi enviada; sincronize e gere uma nova proposta.'});
      }
      remoteWriteStarted=true;
      await updatePage(auth,row.blogger_blog_id,row.blogger_page_id,row.proposed_html);
      const verified=await getPage(auth,row.blogger_blog_id,row.blogger_page_id);
      if(verified?.content!==row.proposed_html){
        await query(`UPDATE page_backups SET status='verification_failed' WHERE id=$1 AND user_id=$2 AND status='applying'`,[id,req.user.id]);claimed=false;
        await audit(req.user.id,'page_proposal_verification_failed',{proposalId:String(id),pageId:String(row.page_id)});
        return res.status(502).json({error:'blogger_page_verification_failed',message:'O Blogger aceitou a solicitação, mas a leitura posterior não confirmou igualdade exata. A proposta foi marcada para verificação manual; não tente publicar novamente sem conferir a página.'});
      }
      const finalizeClient=await pool.connect();
      try{
        await finalizeClient.query('BEGIN');
        await finalizeClient.query(`UPDATE pages SET content_html=$1,content_text=$2,updated_at=COALESCE($3,updated_at),content_hash=$4
          WHERE id=$5 AND user_id=$6`,[row.proposed_html,stripHtml(row.proposed_html),verified.updated||null,integrity.proposedHash,row.page_id,req.user.id]);
        const finalized=await finalizeClient.query(`UPDATE page_backups SET status='applied',applied_at=now() WHERE id=$1 AND user_id=$2 AND status='applying' RETURNING id`,[id,req.user.id]);
        if(!finalized.rowCount)throw new Error('page_proposal_state_transition_lost_after_remote_apply');
        await finalizeClient.query('COMMIT');
        await audit(req.user.id,'page_proposal_applied',{proposalId:String(id),pageId:String(row.page_id)});
      }catch(error){await finalizeClient.query('ROLLBACK');throw error;}
      finally{finalizeClient.release();}
      claimed=false;
      return res.json({ok:true,backupId:id,verified:true});
    }catch(error){
      if(claimed&&!remoteWriteStarted&&row?.id){
        try{await query(`UPDATE page_backups SET status='pending' WHERE id=$1 AND user_id=$2 AND status='applying'`,[row.id,req.user.id]);}catch{}
      } else if(claimed&&remoteWriteStarted&&row?.id){
        // Once a remote write may have started, never return the proposal to pending automatically.
        // Force a fresh manual read of the Blogger page before any retry.
        try{
          await query(`UPDATE page_backups SET status='verification_failed' WHERE id=$1 AND user_id=$2 AND status='applying'`,[row.id,req.user.id]);
          await audit(req.user.id,'page_proposal_write_outcome_uncertain',{proposalId:String(row.id),pageId:String(row.page_id)});
        }catch{}
      }
      next(error);
    }
  });

  router.post('/page-proposals/:id/restore', currentUser, requireCsrf, async(req,res,next)=>{
    let row=null,claimed=false,writeStarted=false;
    try{
      if(!await requirePageBackupSchema(res)) return;
      const id=parsePositiveBigIntId(req.params.id);
      if(!id)return res.status(400).json({error:'invalid_proposal_id'});
      const selected=await query(
        `SELECT pb.*,p.blogger_page_id,p.title,p.url,b.blogger_blog_id FROM page_backups pb
         JOIN pages p ON p.id=pb.page_id JOIN blogs b ON b.id=p.blog_id
         JOIN editorial_selected_blogs selected ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
         WHERE pb.id=$1 AND pb.user_id=$2 AND p.user_id=$2 AND b.user_id=$2`,[id,req.user.id]);
      if(!selected.rowCount)return res.status(404).json({error:'page_backup_not_found'});
      row=selected.rows[0];
      if(row.status!=='applied')return res.status(409).json({error:'page_backup_not_applied'});
      const integrity=verifyProposalBackupIntegrity(row);
      if(!integrity.valid)return res.status(409).json({error:'page_backup_integrity_invalid'});
      const claim=await query(`UPDATE page_backups SET status='restoring' WHERE id=$1 AND user_id=$2 AND status='applied' RETURNING id`,[id,req.user.id]);
      if(!claim.rowCount)return res.status(409).json({error:'page_backup_not_applied'});
      claimed=true;
      const auth=await authForUser(req.user.id);
      const live=await getPage(auth,row.blogger_blog_id,row.blogger_page_id);
      const payloadIdentity=validatePagePayload({
        blogger_page_id:row.blogger_page_id,title:row.title,url:row.url
      },live);
      if(!payloadIdentity.matches){
        await query(`UPDATE page_backups SET status='applied' WHERE id=$1 AND user_id=$2 AND status='restoring'`,[id,req.user.id]);claimed=false;
        return res.status(409).json({error:'page_content_mismatch',reason:payloadIdentity.reason,message:payloadIdentity.message||'A identidade ou o conteúdo da página mudou. Restauração bloqueada.'});
      }
      if(!compareProposalRemoteHtml(live?.content,row.proposed_html).matches){
        await query(`UPDATE page_backups SET status='applied' WHERE id=$1 AND user_id=$2 AND status='restoring'`,[id,req.user.id]);claimed=false;
        return res.status(409).json({error:'blogger_page_changed',message:'A página mudou após a correção. Restauração bloqueada para não sobrescrever alterações novas.'});
      }
      writeStarted=true;
      await updatePage(auth,row.blogger_blog_id,row.blogger_page_id,row.previous_html);
      const verified=await getPage(auth,row.blogger_blog_id,row.blogger_page_id);
      if(verified?.content!==row.previous_html){
        await query(`UPDATE page_backups SET status='verification_failed' WHERE id=$1 AND user_id=$2 AND status='restoring'`,[id,req.user.id]);claimed=false;
        return res.status(502).json({error:'page_restore_verification_failed'});
      }
      const finalizeClient=await pool.connect();
      try{
        await finalizeClient.query('BEGIN');
        await finalizeClient.query(`UPDATE pages SET content_html=$1,content_text=$2,updated_at=COALESCE($3,updated_at),content_hash=$4 WHERE id=$5 AND user_id=$6`,
          [row.previous_html,stripHtml(row.previous_html),verified.updated||null,integrity.previousHash,row.page_id,req.user.id]);
        const finalized=await finalizeClient.query(`UPDATE page_backups SET status='restored',restored_at=now() WHERE id=$1 AND user_id=$2 AND status='restoring' RETURNING id`,[id,req.user.id]);
        if(!finalized.rowCount)throw new Error('page_restore_state_transition_lost');
        await finalizeClient.query('COMMIT');
        await audit(req.user.id,'page_proposal_restored',{proposalId:String(id),pageId:String(row.page_id)});
      }catch(error){await finalizeClient.query('ROLLBACK');throw error;}
      finally{finalizeClient.release();}
      claimed=false;return res.json({ok:true,restored:true,verified:true});
    }catch(error){
      if(claimed&&!writeStarted&&row?.id){try{await query(`UPDATE page_backups SET status='applied' WHERE id=$1 AND user_id=$2 AND status='restoring'`,[row.id,req.user.id]);}catch{}}
      else if(claimed&&writeStarted&&row?.id){
        try{
          await query(`UPDATE page_backups SET status='verification_failed' WHERE id=$1 AND user_id=$2 AND status='restoring'`,[row.id,req.user.id]);
          await audit(req.user.id,'page_restore_write_outcome_uncertain',{proposalId:String(row.id),pageId:String(row.page_id)});
        }catch{}
      }
      next(error);
    }
  });

  return router;
}
