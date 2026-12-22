// Every number that keeps an unattended public endpoint bounded. Change them here only.
export const BODY_BYTES = 32 * 1024 // largest request body that is read
export const WORKS_PER_DAY = 100 // new works per UTC day, whole site
export const PLAYS_PER_DAY = 1000 // new play records per UTC day, whole site
// Sending a play record needs no pass phrase, so this is what bounds the database: a record is at
// most about 13 KB, so one work holds at most about 0.65 MB, and only new works (pass phrase) add room.
export const PLAYS_KEPT = 50 // newest play records kept for each work
export const WORKS_PER_PAGE = 30
export const PLAYS_LISTED = 50
