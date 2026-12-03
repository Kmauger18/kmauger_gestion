// Couche de données : Firebase (Firestore + Authentication) ou mode démo (navigateur)
import { firebaseConfig, firebaseActif, FIREBASE_SDK } from '../firebase-config.js?v=202612031013';
import { TEXTES_ORIGINE, LIENS_ORIGINE, LIVRES_ORIGINE, PHOTOS_ORIGINE, ALBUMS_ORIGINE, CATEGORIES_ORIGINE, REALISATIONS_ORIGINE } from './donnees.js?v=202612031013';

export const COLLECTIONS = ['contenu', 'images', 'livres', 'albums', 'photos', 'projets', 'realisations', 'cosplays'];
export const mode = firebaseActif ? 'firebase' : 'demo';

// Données en mémoire : { livres: { id: {...} }, ... }
export const db = Object.fromEntries(COLLECTIONS.map(c => [c, {}]));
export let albumsBloques = false;
const abonnes = new Set();
let notifPrevue = false;
function notifier() {
  if (notifPrevue) return;
  notifPrevue = true;
  queueMicrotask(() => { notifPrevue = false; abonnes.forEach(f => { try { f(); } catch (e) { console.error(e); } }); });
}
export function surChangement(f) { abonnes.add(f); return () => abonnes.delete(f); }

// ---------- Erreurs ----------
export let erreurLecture = null;
let gestionnaireErreur = () => {};
export function surErreur(f) { gestionnaireErreur = f; }
export function utilisateurCourant() { return fb?.auth?.currentUser?.email || (mode === 'demo' ? 'mode démo' : ''); }
export function messageErreur(err) {
  const code = err?.code || '';
  if (code === 'categorie-non-vide') return err.message;
  if (code.includes('permission-denied')) return `Firebase a refusé l'accès (compte : ${utilisateurCourant() || 'aucun'}). Vérifiez que les règles du fichier firestore.rules sont bien publiées dans Firebase, puis reconnectez-vous.`;
  if (code.includes('unavailable') || code.includes('network')) return 'Firebase est injoignable (pas de réseau, ou un bloqueur de publicité). Les modifications sont gardées sur l\'appareil et partiront dès que la connexion revient.';
  if (code.includes('unauthenticated')) return 'Session expirée : déconnectez-vous puis reconnectez-vous.';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found') || code.includes('invalid-email')) return 'E-mail ou mot de passe incorrect.';
  if (code.includes('too-many-requests')) return 'Trop d\'essais. Patientez quelques minutes ou réinitialisez le mot de passe.';
  if (code.includes('user-disabled')) return 'Ce compte a été désactivé.';
  if (code.includes('resource-exhausted') || /exceeds the maximum/i.test(err?.message || '')) return 'Fichier trop lourd pour la base. Essayez une image plus petite.';
  if (code.includes('quota') || err?.name === 'QuotaExceededError') return 'Mémoire du navigateur pleine (mode démo) : supprimez quelques images de démonstration.';
  return 'Erreur : ' + (err?.message || code || 'inconnue');
}

// Attend la confirmation du serveur au plus 8 s ; au-delà, l'écriture reste en file
// d'attente sur l'appareil et une erreur éventuelle est signalée plus tard.
function suivre(promesse) {
  let regle = false;
  const delai = new Promise(res => setTimeout(() => { if (!regle) { regle = true; res('attente'); } }, 8000));
  const suivie = promesse.then(v => { regle = true; return v; }, e => { if (regle) gestionnaireErreur(e); regle = true; throw e; });
  suivie.catch(() => {});
  return Promise.race([suivie, delai]);
}

export function liste(col) {
  return Object.entries(db[col]).map(([id, v]) => ({ id, ...v })).sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0));
}
export function obtenir(col, id) { const v = db[col][id]; return v ? { id, ...v } : null; }
export function textes() { return { ...TEXTES_ORIGINE, ...(db.contenu.textes || {}) }; }
export function liens() { return { ...LIENS_ORIGINE, ...(db.contenu.liens || {}) }; }
export function image(cle) { return db.images[cle]?.data || ''; }
export function projetsAImporter() { return Object.keys(db.projets).length > 0 && !Object.keys(db.realisations).length; }
export function baseVide() { return !Object.keys(db.contenu).length && !Object.keys(db.livres).length && !Object.keys(db.photos).length; }

function idAleatoire() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
function nettoyer(obj) { return JSON.parse(JSON.stringify(obj)); }

// =====================================================================
//  MODE DÉMO
// =====================================================================
const CLE_DEMO = 'kmauger-gestion-demo-v3';
function contenuOrigine() {
  const d = Object.fromEntries(COLLECTIONS.map(c => [c, {}]));
  d.contenu = { textes: { ...TEXTES_ORIGINE }, liens: { ...LIENS_ORIGINE } };
  LIVRES_ORIGINE.forEach((e, i) => d.livres['liv' + i] = { ...e });
  ALBUMS_ORIGINE.forEach(({ id, ...e }) => d.albums[id] = e);
  PHOTOS_ORIGINE.forEach((e, i) => d.photos['pho' + i] = { ...e });
  CATEGORIES_ORIGINE.forEach(({ id, ...e }) => d.projets[id] = e);
  REALISATIONS_ORIGINE.forEach((e, i) => d.realisations['rea' + i] = { ...e });
  return d;
}
const demo = {
  charger() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(CLE_DEMO)); } catch (e) { d = null; }
    if (!d) d = contenuOrigine();
    COLLECTIONS.forEach(c => { db[c] = d[c] || {}; });
    try { this.sauver(); } catch (e) {}
  },
  sauver() { localStorage.setItem(CLE_DEMO, JSON.stringify(db)); },
  reinitialiser() { try { localStorage.removeItem(CLE_DEMO); } catch (e) {} this.charger(); notifier(); }
};
export function reinitialiserDemo() { demo.reinitialiser(); }
// En démo, une écriture qui dépasse la mémoire du navigateur est annulée
function sauverDemo(annuler) { try { demo.sauver(); } catch (e) { annuler(); throw e; } notifier(); }

// =====================================================================
//  FIREBASE
// =====================================================================
let fb = null;
async function chargerFirebase() {
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${FIREBASE_SDK}/firebase-app.js`),
    import(`${FIREBASE_SDK}/firebase-auth.js`),
    import(`${FIREBASE_SDK}/firebase-firestore.js`)
  ]);
  const app = appMod.initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  let fs;
  try {
    fs = fsMod.initializeFirestore(app, { localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }) });
  } catch (e) {
    fs = fsMod.getFirestore(app);
  }
  fb = { auth, fs, a: authMod, f: fsMod };
}

let desabonnements = [];
let premiersChargements = new Set();
export function chargementTermine() { return mode === 'demo' || premiersChargements.size >= COLLECTIONS.length; }
function ecouterTout() {
  desabonnements.forEach(u => u());
  premiersChargements = new Set();
  desabonnements = COLLECTIONS.map(c => fb.f.onSnapshot(fb.f.collection(fb.fs, c), snap => {
    const m = {};
    snap.forEach(d => { m[d.id] = d.data(); });
    db[c] = m;
    premiersChargements.add(c);
    if (erreurLecture) erreurLecture = null;
    notifier();
  }, err => {
    // Albums : collection récente, peut-être pas encore autorisée dans les règles Firestore
    if (c === 'albums') { console.warn('Albums non lisibles (règles Firestore à publier)', err); db.albums = {}; albumsBloques = true; premiersChargements.add(c); notifier(); return; }
    console.error('Lecture ' + c, err); erreurLecture = err; premiersChargements.add(c); notifier();
  }));
}

// =====================================================================
//  API commune
// =====================================================================
export async function initialiser() {
  if (mode === 'demo') { demo.charger(); return; }
  await chargerFirebase();
}

export function surConnexion(cb) {
  if (mode === 'demo') {
    let connecte = false;
    try { connecte = sessionStorage.getItem('kmauger-demo-session') === '1'; } catch (e) {}
    cb(connecte ? { email: 'demo@exemple.fr', demo: true } : null);
    return;
  }
  fb.a.onAuthStateChanged(fb.auth, user => {
    if (user) ecouterTout(); else { desabonnements.forEach(u => u()); desabonnements = []; }
    cb(user);
  });
}

export async function connexion(email, motDePasse) {
  if (mode === 'demo') {
    try { sessionStorage.setItem('kmauger-demo-session', '1'); } catch (e) {}
    return { email: 'demo@exemple.fr', demo: true };
  }
  await fb.a.setPersistence(fb.auth, fb.a.browserLocalPersistence);
  const r = await fb.a.signInWithEmailAndPassword(fb.auth, email, motDePasse);
  return r.user;
}

export async function motDePasseOublie(email) {
  if (mode === 'demo') return;
  await fb.a.sendPasswordResetEmail(fb.auth, email);
}

export async function deconnexion() {
  if (mode === 'demo') { try { sessionStorage.removeItem('kmauger-demo-session'); } catch (e) {} location.reload(); return; }
  await fb.a.signOut(fb.auth);
}

export async function enregistrer(col, id, donnees) {
  const data = nettoyer(donnees);
  if (mode === 'demo') { const avant = db[col][id]; db[col][id] = data; sauverDemo(() => { if (avant) db[col][id] = avant; else delete db[col][id]; }); return; }
  return suivre(fb.f.setDoc(fb.f.doc(fb.fs, col, id), data));
}
export async function creer(col, donnees) {
  const id = idAleatoire();
  await enregistrer(col, id, donnees);
  return id;
}
export async function modifier(col, id, champs) {
  const data = nettoyer(champs);
  if (mode === 'demo') { const avant = db[col][id]; db[col][id] = { ...(avant || {}), ...data }; sauverDemo(() => { if (avant) db[col][id] = avant; else delete db[col][id]; }); return; }
  return suivre(fb.f.setDoc(fb.f.doc(fb.fs, col, id), data, { merge: true }));
}
export async function supprimer(col, id) {
  if (mode === 'demo') { delete db[col][id]; demo.sauver(); notifier(); return; }
  return suivre(fb.f.deleteDoc(fb.f.doc(fb.fs, col, id)));
}

// Plusieurs écritures : [{ type: 'set'|'merge'|'delete', col, id, data }]
export async function lot(operations) {
  if (mode === 'demo') {
    operations.forEach(o => {
      if (o.type === 'delete') delete db[o.col][o.id];
      else if (o.type === 'merge') db[o.col][o.id] = { ...(db[o.col][o.id] || {}), ...nettoyer(o.data) };
      else db[o.col][o.id] = nettoyer(o.data);
    });
    demo.sauver(); notifier(); return;
  }
  for (let i = 0; i < operations.length; i += 400) {
    const b = fb.f.writeBatch(fb.fs);
    operations.slice(i, i + 400).forEach(o => {
      const ref = fb.f.doc(fb.fs, o.col, o.id);
      if (o.type === 'delete') b.delete(ref);
      else if (o.type === 'merge') b.set(ref, nettoyer(o.data), { merge: true });
      else b.set(ref, nettoyer(o.data));
    });
    const r = await suivre(b.commit());
    if (r === 'attente') return 'attente';
  }
}

// ---------- Photos de la galerie : aperçu dans « photos », grande version dans « photos_hd » ----------
export async function ajouterPhoto(meta, apercu, hd) {
  const id = idAleatoire();
  if (mode === 'demo') {
    // Le navigateur a peu de place : en démo on ne garde que l'aperçu
    db.photos[id] = nettoyer({ ...meta, apercu, hd: false });
    sauverDemo(() => { delete db.photos[id]; });
    return id;
  }
  await suivre(fb.f.setDoc(fb.f.doc(fb.fs, 'photos_hd', id), { data: hd }));
  await suivre(fb.f.setDoc(fb.f.doc(fb.fs, 'photos', id), nettoyer({ ...meta, apercu, hd: true })));
  return id;
}
export async function supprimerPhoto(id) {
  const p = obtenir('photos', id);
  await supprimer('photos', id);
  if (p?.hd && mode === 'firebase') await suivre(fb.f.deleteDoc(fb.f.doc(fb.fs, 'photos_hd', id)));
}

// ---------- Images fixes du site (bannières, cartes, portrait) ----------
export function changerImage(cle, data) { return enregistrer('images', cle, { data, modifieLe: Date.now() }); }
export function retirerImage(cle) { return supprimer('images', cle); }

// ---------- Contenu d'origine ----------
export async function importerOrigine({ ecraser = false } = {}) {
  const ops = [];
  const set = (col, id, data) => ops.push({ type: 'set', col, id, data });
  if (ecraser || !db.contenu.textes) set('contenu', 'textes', TEXTES_ORIGINE);
  if (ecraser || !db.contenu.liens) set('contenu', 'liens', LIENS_ORIGINE);
  if (ecraser || !Object.keys(db.livres).length) LIVRES_ORIGINE.forEach((e, i) => set('livres', 'origine' + i, e));
  // Catégories : reprend celles qui existent déjà (même nom), crée les autres
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const idCat = {};
  CATEGORIES_ORIGINE.forEach(({ id, ...e }) => {
    const exist = Object.entries(db.projets).find(([, c]) => norm(c.titre) === norm(e.titre));
    if (exist && !ecraser) {
      idCat[id] = exist[0];
      // Ancienne image d'exemple : remplacée par la nouvelle
      if (/images\.unsplash\.com\/photo-(1559028012|1551650975)/.test(exist[1].image || '')) ops.push({ type: 'merge', col: 'projets', id: exist[0], data: { image: e.image } });
    } else { idCat[id] = exist ? exist[0] : id; set('projets', idCat[id], e); }
  });
  if (ecraser || !Object.keys(db.realisations).length) REALISATIONS_ORIGINE.forEach((e, i) => set('realisations', 'origine' + i, { ...e, categorie: idCat[e.categorie] || e.categorie }));
  ajouterAlbumsOrigine(ops);
  if (!ops.length) return 0;
  await lot(ops);
  return ops.length;
}

// Albums photo d'origine et leurs photos : ajoutés s'ils manquent (même titre / même image)
function ajouterAlbumsOrigine(ops) {
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const idAlbum = {};
  ALBUMS_ORIGINE.forEach(({ id, ...a }) => {
    const exist = Object.entries(db.albums).find(([, x]) => norm(x.titre) === norm(a.titre));
    if (exist) idAlbum[id] = exist[0];
    else { idAlbum[id] = id; ops.push({ type: 'set', col: 'albums', id, data: a }); }
  });
  const deja = new Set(Object.values(db.photos).map(p => p.apercu));
  PHOTOS_ORIGINE.forEach((p, i) => {
    if (deja.has(p.apercu)) return;
    ops.push({ type: 'set', col: 'photos', id: `origine-${p.album || 'photo'}-${String(i + 1).padStart(2, '0')}`, data: { ...p, album: idAlbum[p.album] || p.album || '', ajouteLe: Date.now() } });
  });
}

// ---------- Mise à jour automatique (une fois, à l'ouverture) ----------
// Corrige le contenu hérité de la maquette : textes en anglais, e-mail public absent,
// photos et images d'exemple (Unsplash). Ne touche jamais à ce que vous avez saisi vous-même.
const ANCIENS_TEXTES = {
  accueil_eyebrow: ['Personal creative universe · Bienvenue', 'Univers créatif · Bienvenue'],
  accueil_image_tag: ['KMAUGER. — Creative universe', 'KMAUGER. — Univers créatif'],
  contact_bloc_titre: ['Let’s create\nsomething.', 'Créons quelque\nchose ensemble.'],
};
const VERSION_MAJ = 6;
// v6 : sous-domaines (mijote., scriptorium.kmauger.com) dans les liens des projets
const NOUVELLES_ADRESSES = [['https://kmauger18.github.io/mijote/', 'https://mijote.kmauger.com/'], ['https://kmauger18.github.io/Scriptorium/', 'https://scriptorium.kmauger.com/']];
// v5 : textes réécrits (plus concrets) — remplacés seulement s'ils n'ont pas été personnalisés
const TEXTES_V5_ANCIENS = {"accueil_eyebrow": "Univers créatif · Bienvenue", "accueil_titre": "Des idées.\n*Des univers.*\nUne signature.", "accueil_intro": "Je suis Kéliann Mauger. J’explore différentes formes de création, de l’écriture à l’image, du numérique au costume. Voici mon univers.", "accueil_bouton": "Découvrir mon univers", "accueil_image_tag": "KMAUGER. — Univers créatif", "accueil_citation": "« Créer, explorer, raconter. »", "accueil_citation_sous": "Une identité · Plusieurs passions", "accueil_univers_eyebrow": "Explorer", "accueil_univers_titre": "Mes univers", "accueil_chiffres_eyebrow": "En quelques chiffres", "accueil_edito_eyebrow": "Au-delà du portfolio", "accueil_edito": "Un espace pour présenter ce que je crée, partager ce qui m’inspire et faire découvrir les coulisses de chaque projet. Bienvenue dans mon monde.", "accueil_cta_titre": "Une idée, un projet,\n*une collaboration ?*", "accueil_cta_texte": "Parlons-en : chaque nouvelle rencontre est le début d’une nouvelle histoire.", "accueil_cta_bouton": "Me contacter", "apropos_eyebrow": "Derrière la signature", "apropos_titre": "Enchanté,\n*moi c’est Kéliann.*", "apropos_intro": "Créativité, curiosité et envie d’explorer différents moyens de donner vie aux idées.", "apropos_bloc_eyebrow": "Kéliann Mauger · KMAUGER.", "apropos_bloc_titre": "Plusieurs passions.\nUne même envie de créer.", "apropos_p1": "Je suis Kéliann Mauger. J’ai créé cet espace pour réunir les différents univers qui me passionnent : l’écriture, la photographie, la création numérique et le cosplay.", "apropos_p2": "KMAUGER. est à la fois un portfolio et un lieu de partage. J’y présente mes réalisations, mes expérimentations et les projets qui évoluent au fil du temps.", "apropos_chiffres_eyebrow": "En quelques chiffres", "apropos_valeurs_eyebrow": "Ce qui m’anime", "apropos_v1_titre": "Curiosité", "apropos_v1_texte": "Apprendre en faisant : chaque nouveau projet est l’occasion d’explorer un outil, une technique ou un genre.", "apropos_v2_titre": "Exigence", "apropos_v2_texte": "Soigner les détails, du choix d’un mot à l’alignement d’un pixel.", "apropos_v3_titre": "Partage", "apropos_v3_texte": "Montrer les coulisses autant que le résultat, pour inspirer et échanger.", "apropos_univers_eyebrow": "Mes univers", "contact_eyebrow": "Entrer en contact", "contact_titre": "Une idée ?\n*Parlons-en.*", "contact_intro": "Une question, une proposition, une collaboration ou simplement l’envie d’échanger autour d’un projet ? Retrouve-moi sur mes réseaux.", "contact_raisons_eyebrow": "Pourquoi m’écrire", "contact_r4_texte": "Un avis, une suggestion, ou juste l’envie de dire bonjour.", "contact_bloc_eyebrow": "Restons connectés", "contact_bloc_titre": "Créons quelque\nchose ensemble."};
const CHAMPS_FICHE = ['lieu', 'themes', 'personnages', 'indices', 'extrait', 'citations', 'musique', 'playlist', 'coulisses', 'suite'];
export async function miseAJourContenu() {
  if (!chargementTermine() || !db.contenu.liens || (db.contenu.liens.majContenu || 0) >= VERSION_MAJ) return 0;
  const ops = [];
  const t = db.contenu.textes;
  if (t) {
    const champs = {};
    for (const [k, [ancien, nouveau]] of Object.entries(ANCIENS_TEXTES)) if (t[k] === ancien) champs[k] = nouveau;
    if (Object.keys(champs).length) ops.push({ type: 'merge', col: 'contenu', id: 'textes', data: champs });
  }
  const l = db.contenu.liens;
  ops.push({ type: 'merge', col: 'contenu', id: 'liens', data: { majContenu: version, ...(String(l.email || '').trim() || (l.majContenu || 0) >= 1 ? {} : { email: LIENS_ORIGINE.email }) } });
  // v2 : contenu de la fiche détaillée pour les livres d'origine (champs encore absents seulement)
  const normTitre = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, '').toLowerCase().trim();
  for (const [id, liv] of Object.entries(db.livres)) {
    const o = LIVRES_ORIGINE.find(x => normTitre(x.titre) === normTitre(liv.titre));
    if (!o) continue;
    const champs = Object.fromEntries(CHAMPS_FICHE.filter(k => o[k] && liv[k] === undefined).map(k => [k, o[k]]));
    if (Object.keys(champs).length) ops.push({ type: 'merge', col: 'livres', id, data: champs });
  }
  // v3 : albums photo (ST-Line). L'album est écrit à part : si les règles Firestore
  // ne l'autorisent pas encore, les photos sont ajoutées quand même et l'album sera retenté.
  let version = VERSION_MAJ;
  if ((db.contenu.liens.majContenu || 0) < 3) {
    const tmp = []; ajouterAlbumsOrigine(tmp);
    const opsAlbums = tmp.filter(o => o.col === 'albums');
    ops.push(...tmp.filter(o => o.col !== 'albums'));
    if (opsAlbums.length) { try { await lot(opsAlbums); } catch (e) { console.warn('Album non créé (règles Firestore ?)', e); version = 2; } }
  }
  if (t && t.photo_themes_eyebrow !== undefined && t.photo_raccourcis_eyebrow === undefined) ops.push({ type: 'merge', col: 'contenu', id: 'textes', data: { photo_raccourcis_eyebrow: 'Albums' } });
  // v4 : Scriptorium ajouté aux sites web ; Mijote en ligne (version web + APK Android)
  if ((db.contenu.liens.majContenu || 0) < 4) {
    const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const reals = Object.entries(db.realisations);
    const origine = titre => REALISATIONS_ORIGINE.find(x => norm(x.titre) === norm(titre));
    const sc = origine('Scriptorium');
    if (sc && !reals.some(([, x]) => norm(x.titre) === 'scriptorium')) {
      const catOrigine = CATEGORIES_ORIGINE.find(c => c.id === sc.categorie);
      const cat = Object.entries(db.projets).find(([, c]) => norm(c.titre) === norm(catOrigine?.titre))?.[0];
      if (cat) {
        const ordre = Math.max(0, ...reals.filter(([, x]) => x.categorie === cat).map(([, x]) => Number(x.ordre) || 0)) + 1;
        ops.push({ type: 'set', col: 'realisations', id: 'origine-scriptorium', data: { ...sc, categorie: cat, ordre } });
      }
    }
    const mij = origine('Mijote'), doc = reals.find(([, x]) => norm(x.titre) === 'mijote');
    if (mij && doc) {
      const [id, x] = doc, champs = {};
      // N'écrase que ce qui n'a pas été personnalisé
      if (!x.lien) Object.assign(champs, { lien: mij.lien, libelleLien: mij.libelleLien });
      if (!x.lien2) Object.assign(champs, { lien2: mij.lien2, libelleLien2: mij.libelleLien2 });
      if (x.statut === 'beta') champs.statut = mij.statut;
      if (x.plateforme === 'Android') champs.plateforme = mij.plateforme;
      if (x.technologies === 'HTML, CSS, JavaScript, Capacitor') champs.technologies = mij.technologies;
      if (/1 187 recettes/.test(x.points || '')) champs.points = mij.points;
      if (/Plus de 1 100 recettes/.test(x.description || '')) champs.description = mij.description;
      if (Object.keys(champs).length) ops.push({ type: 'merge', col: 'realisations', id, data: champs });
    }
  }
  if (t && (db.contenu.liens.majContenu || 0) < 5) {
    const champs = {};
    for (const [k, ancien] of Object.entries(TEXTES_V5_ANCIENS)) if (t[k] === ancien) champs[k] = TEXTES_ORIGINE[k];
    if (Object.keys(champs).length) ops.push({ type: 'merge', col: 'contenu', id: 'textes', data: champs });
  }
  if ((db.contenu.liens.majContenu || 0) < 6) {
    const neuve = u => NOUVELLES_ADRESSES.reduce((v, [a, b]) => (v || '').startsWith(a) ? b + v.slice(a.length) : v, u);
    for (const [id, r] of Object.entries(db.realisations)) {
      const champs = {};
      for (const k of ['lien', 'lien2']) if (r[k] && neuve(r[k]) !== r[k]) champs[k] = neuve(r[k]);
      if (Object.keys(champs).length) ops.push({ type: 'merge', col: 'realisations', id, data: champs });
    }
  }
  const unsplash = v => /images\.unsplash\.com/.test(v || '');
  for (const [id, p] of Object.entries(db.photos)) if (unsplash(p.apercu) && p.visible !== false) ops.push({ type: 'merge', col: 'photos', id, data: { visible: false } });
  const jeux = CATEGORIES_ORIGINE.find(c => c.id === 'jeux');
  for (const [id, c] of Object.entries(db.projets)) if (unsplash(c.image)) ops.push({ type: 'merge', col: 'projets', id, data: { image: /jeu/i.test(c.titre) ? jeux.image : '' } });
  await lot(ops);
  return ops.length - 1;
}

// ---------- Sauvegarde ----------
export function exporter() {
  return JSON.stringify({ application: 'kmauger-gestion', version: 1, date: new Date().toISOString(), donnees: db }, null, 2);
}
