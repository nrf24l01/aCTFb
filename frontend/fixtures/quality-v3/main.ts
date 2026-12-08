import { createApp } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '../../src/style.css'
import Specimen from './Specimen.vue'

// Test/development HTML entry only: no production-router demo destination and no real identity.
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/boards/:boardUuid/modules/:moduleUuid', name: 'module', component: { render: () => null } }],
})
await router.push('/boards/specimen/modules/specimen')
createApp(Specimen).use(router).mount('#app')
