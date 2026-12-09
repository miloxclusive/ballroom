// ─────────────────────────────────────────────────────────────
//  Amis
//  - une amitié = un document "friendships" (les 2 comptes, qui a demandé, en attente ou acceptée)
//  - GET    /api/friends           → mes amis (+ en ligne ?), demandes reçues, demandes envoyées
//  - POST   /api/friends/:uid      → demander en ami (ou accepter si l'autre m'a déjà demandé)
//  - DELETE /api/friends/:uid      → refuser / annuler / retirer
//  - GET    /api/users-search?q=   → trouver quelqu'un par son pseudo
// ─────────────────────────────────────────────────────────────
const express = require('express');
const { getAuth } = require('firebase-admin/auth');
const { FieldValue } = require('firebase-admin/firestore');

const pairId = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
async function whoIs(req) {
  const m = String(req.headers.authorization || '').match(/^Bearer (.+)$/);
  if (!m) return null;
  try { return await getAuth().verifyIdToken(m[1]); } catch { return null; }
}
// Juste ce qu'il faut pour afficher quelqu'un dans une liste
function mini(uid, u) {
  const photoAt = u.photoAt && typeof u.photoAt.toMillis === 'function' ? u.photoAt.toMillis() : 0;
  return {
    uid,
    name: u.name || 'Anonyme',
    photo: u.photo ? `/api/users/${uid}/photo?v=${photoAt}` : u.googlePhoto || null,
    color: u.color || null,
  };
}

// Statut entre 2 comptes : 'none' | 'friends' | 'sent' (j'ai demandé) | 'received' (on m'a demandé)
async function friendStatus(db, me, other) {
  if (!db || !me || !other || me === other) return 'none';
  const snap = await db.collection('friendships').doc(pairId(me, other)).get();
  if (!snap.exists) return 'none';
  const f = snap.data();
  if (f.status === 'accepted') return 'friends';
  return f.from === me ? 'sent' : 'received';
}
const areFriends = async (db, a, b) => (await friendStatus(db, a, b)) === 'friends';

async function friendsOf(db, uid) {
  const snap = await db.collection('friendships').where('users', 'array-contains', uid).limit(500).get();
  return snap.docs.map((d) => d.data());
}

function friendRoutes(db, { isOnline = () => false, notify = () => {} } = {}) {
  const router = express.Router();
  router.use(express.json({ limit: '20kb' }));
  const off = (res) => res.status(503).json({ error: 'Base de données non connectée.' });

  router.get('/api/friends', async (req, res) => {
    if (!db) return off(res);
    const me = await whoIs(req);
    if (!me) return res.status(401).json({ error: 'Pas connecté' });
    try {
      const links = await friendsOf(db, me.uid);
      const others = links.map((f) => f.users.find((u) => u !== me.uid)).filter(Boolean);
      const refs = others.map((u) => db.collection('users').doc(u));
      const users = refs.length ? await db.getAll(...refs) : [];
      const byUid = new Map(users.filter((s) => s.exists).map((s) => [s.id, mini(s.id, s.data())]));
      const out = { friends: [], received: [], sent: [] };
      for (const f of links) {
        const other = f.users.find((u) => u !== me.uid);
        const u = byUid.get(other);
        if (!u) continue;
        if (f.status === 'accepted') out.friends.push({ ...u, online: isOnline(other) });
        else if (f.from === me.uid) out.sent.push(u);
        else out.received.push(u);
      }
      out.friends.sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
      res.json(out);
    } catch (e) { console.warn('Amis illisibles :', e.message); res.status(500).json({ error: 'Erreur' }); }
  });

  router.post('/api/friends/:uid', async (req, res) => {
    if (!db) return off(res);
    const me = await whoIs(req);
    if (!me) return res.status(401).json({ error: 'Pas connecté' });
    const other = String(req.params.uid).slice(0, 128);
    if (other === me.uid) return res.status(400).json({ error: 'C’est toi 🙂' });
    try {
      const target = await db.collection('users').doc(other).get();
      if (!target.exists) return res.status(404).json({ error: 'Compte introuvable' });
      const ref = db.collection('friendships').doc(pairId(me.uid, other));
      const snap = await ref.get();
      const myName = ((await db.collection('users').doc(me.uid).get()).data() || {}).name || 'Quelqu’un';
      if (snap.exists) {
        const f = snap.data();
        if (f.status === 'accepted') return res.json({ status: 'friends' });
        if (f.from === me.uid) return res.json({ status: 'sent' });
        // L'autre m'avait demandé : j'accepte
        await ref.set({ status: 'accepted', since: FieldValue.serverTimestamp() }, { merge: true });
        notify(other, 'friend:accepted', { uid: me.uid, name: myName });
        return res.json({ status: 'friends' });
      }
      await ref.set({ users: [me.uid, other], from: me.uid, status: 'pending', at: FieldValue.serverTimestamp() });
      notify(other, 'friend:request', { uid: me.uid, name: myName });
      res.json({ status: 'sent' });
    } catch (e) { console.warn('Demande d’ami impossible :', e.message); res.status(500).json({ error: 'Erreur' }); }
  });

  router.delete('/api/friends/:uid', async (req, res) => {
    if (!db) return off(res);
    const me = await whoIs(req);
    if (!me) return res.status(401).json({ error: 'Pas connecté' });
    const other = String(req.params.uid).slice(0, 128);
    try {
      await db.collection('friendships').doc(pairId(me.uid, other)).delete();
      res.json({ status: 'none' });
    } catch { res.status(500).json({ error: 'Erreur' }); }
  });

  // Recherche par pseudo (petite base : on filtre en mémoire)
  router.get('/api/users-search', async (req, res) => {
    if (!db) return off(res);
    const me = await whoIs(req);
    if (!me) return res.status(401).json({ error: 'Pas connecté' });
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 40);
    if (q.length < 2) return res.json([]);
    try {
      const snap = await db.collection('users').limit(2000).get();
      const list = snap.docs
        .filter((d) => d.id !== me.uid && d.data().nameSet !== false && String(d.data().name || '').toLowerCase().includes(q))
        .map((d) => mini(d.id, d.data()))
        .sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1))
        .slice(0, 8);
      res.json(list);
    } catch { res.status(500).json({ error: 'Erreur' }); }
  });

  return router;
}

module.exports = { friendRoutes, friendStatus, areFriends, mini, whoIsToken: whoIs };
