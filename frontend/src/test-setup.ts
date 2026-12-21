// Registers the application i18n instance for every component test so
// components using useI18n() mount exactly as they do in the app.
import { config } from '@vue/test-utils'
import { i18n } from '@/shared/i18n'

config.global.plugins = [i18n]
