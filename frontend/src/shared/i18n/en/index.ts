/**
 * English catalog root. Feature groups mirror the brief's inventory:
 * common, auth, navigation, boards, challenges, submissions, instances,
 * scoreboard, studio, admin, errors, specialized.
 *
 * Keys are semantic and stable; never use raw copy as a key. Interpolation
 * uses named parameters. Plural forms use vue-i18n's `|` variants in the same
 * position for both catalogs (en: one|other, ru: one|few|many|other) — the
 * parity check enforces an identical variant count.
 */
import common from './common'
import auth from './auth'
import navigation from './navigation'
import boards from './boards'
import challenges from './challenges'
import submissions from './submissions'
import instances from './instances'
import scoreboard from './scoreboard'
import studio from './studio'
import admin from './admin'
import errors from './errors'
import specialized from './specialized'

export default {
  common,
  auth,
  navigation,
  boards,
  challenges,
  submissions,
  instances,
  scoreboard,
  studio,
  admin,
  errors,
  specialized,
}
