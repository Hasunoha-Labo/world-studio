// The shelf in D1. Callers pass only what parseWork / parsePlay returned; nothing here validates.
import { PLAYS_KEPT, PLAYS_LISTED, PLAYS_PER_DAY, WORKS_PER_DAY } from './limits.mjs'

// A hidden parent disappears from its remixes too: neither its id nor its title is returned.
const WORK = `SELECT w.id, w.created, w.plays, w.clears, w.body, p.id AS parent, json_extract(p.body, '$.title') AS parentTitle
  FROM works w LEFT JOIN works p ON p.id = w.parent AND p.hidden = 0
  WHERE w.hidden = 0`

const fromRow = ({ body, ...server }) => ({ ...JSON.parse(body), ...server })

const today = () => new Date().toISOString().slice(0, 10)
const used = (day, kind) => `COALESCE((SELECT used FROM usage WHERE day = ${day} AND kind = '${kind}'), 0)`
// Runs last in its batch, so every statement before it sees the same count.
const countOne = (db, day, kind, limit) =>
  db
    .prepare(
      `INSERT INTO usage (day, kind, used) VALUES (?1, ?2, 1)
       ON CONFLICT (day, kind) DO UPDATE SET used = used + 1 WHERE used < ?3`,
    )
    .bind(day, kind, limit)

export async function listWorks(db, before, limit) {
  const { results } = await db
    .prepare(`${WORK} AND w.created < ?1 ORDER BY w.created DESC LIMIT ?2`)
    .bind(before, limit + 1)
    .all()
  const works = results.slice(0, limit).map(fromRow)
  return { works, next: results.length > limit ? works[limit - 1].created : null }
}

export async function findWork(db, id) {
  const row = await db.prepare(`${WORK} AND w.id = ?1`).bind(id).first()
  return row && fromRow(row)
}

// False when the day's limit is reached. A batch is one transaction, so concurrent posts cannot pass it.
export async function addWork(db, id, keyHash, { parent, ...body }) {
  const day = today()
  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT INTO works (id, key_hash, created, parent, body)
         SELECT ?1, ?2,
           MAX(?3, COALESCE((SELECT MAX(created) + 1 FROM works WHERE hidden = 0), 0)),
           (SELECT id FROM works WHERE id = ?4 AND hidden = 0),
           ?5
         WHERE ${used('?6', 'works')} < ?7`,
      )
      .bind(id, keyHash, Date.now(), parent, JSON.stringify(body), day, WORKS_PER_DAY),
    countOne(db, day, 'works', WORKS_PER_DAY),
  ])
  return insert.meta.changes > 0
}

export function findOwner(db, id) {
  return db.prepare('SELECT key_hash AS keyHash, hidden FROM works WHERE id = ?1').bind(id).first()
}

// Asked again, it writes nothing: rows written are billed.
export function hideWork(db, id) {
  return db.prepare('UPDATE works SET hidden = 1 WHERE id = ?1 AND hidden = 0').bind(id).run()
}

// False when the day's limit is reached.
export async function addPlay(db, id, play) {
  const day = today()
  const open = `${used('?2', 'plays')} < ?3`
  const [insert] = await db.batch([
    db
      .prepare(`INSERT INTO plays (work, created, body) SELECT ?1, ?4, ?5 WHERE ${open}`)
      .bind(id, day, PLAYS_PER_DAY, Date.now(), JSON.stringify(play)),
    db
      .prepare(`UPDATE works SET plays = plays + 1, clears = clears + ?4 WHERE id = ?1 AND ${open}`)
      .bind(id, day, PLAYS_PER_DAY, Number(play.cleared)),
    db
      .prepare(
        `DELETE FROM plays WHERE work = ?1
         AND id <= (SELECT id FROM plays WHERE work = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)`,
      )
      .bind(id, PLAYS_KEPT),
    countOne(db, day, 'plays', PLAYS_PER_DAY),
  ])
  return insert.meta.changes > 0
}

// The JSON text of the play list, or null for an unknown work. The stored bodies are our own
// JSON.stringify output and are joined as text: 50 records at their largest are 640 KB, and parsing
// and rebuilding them would only cost CPU time, which is billed.
export async function listPlays(db, id) {
  const [work, plays] = await db.batch([
    db.prepare('SELECT 1 FROM works WHERE id = ?1 AND hidden = 0').bind(id),
    db.prepare('SELECT id, created, body FROM plays WHERE work = ?1 ORDER BY id DESC LIMIT ?2').bind(id, PLAYS_LISTED),
  ])
  if (!work.results.length) return null
  const rows = plays.results.map((p) => `{"id":${p.id},"created":${p.created},${p.body.slice(1)}`)
  return `{"plays":[${rows.join(',')}]}`
}
