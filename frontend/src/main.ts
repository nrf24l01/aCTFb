import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-sans/700.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import '@fontsource/ibm-plex-mono/700.css'
import '@/style.css'

import { createApp } from 'vue'
import { initializeTheme } from '@/shared/theme'
import { i18n } from '@/shared/i18n'
import { installMarkdownCodeCopy } from '@/shared/lib/markdown'
import App from './app/App.vue'
import router from './app/router'

// Resolve the validated local preference before the first render so the app
// never flashes the wrong palette. Only a registered theme ID is ever stored.
initializeTheme()

// One delegated listener for every rendered code block's Copy control.
installMarkdownCodeCopy()

createApp(App).use(i18n).use(router).mount('#app')
