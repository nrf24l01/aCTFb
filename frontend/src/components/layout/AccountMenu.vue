<script setup lang="ts">
import { ChevronDownIcon, UserRoundIcon } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import LocaleSwitcher from './LocaleSwitcher.vue'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

defineProps<{ username: string; studioPath?: string; platformAdmin?: boolean }>()
const emit = defineEmits<{ signOut: [] }>()
const { t } = useI18n()
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" :aria-label="t('auth.accountMenu')" class="h-10 max-w-48 gap-2 px-2 max-md:min-h-11">
        <UserRoundIcon aria-hidden="true" class="size-4" />
        <span class="hidden truncate sm:inline">{{ username }}</span>
        <ChevronDownIcon aria-hidden="true" class="hidden size-4 sm:inline" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="min-w-52" :aria-label="t('auth.accountActions')">
      <DropdownMenuLabel class="max-w-64 truncate">{{ username }}</DropdownMenuLabel>
      <DropdownMenuItem as-child><RouterLink to="/profile">{{ t('navigation.profile') }}</RouterLink></DropdownMenuItem>
      <DropdownMenuItem as-child><RouterLink to="/profile#profile-appearance-heading">{{ t('auth.appearance') }}</RouterLink></DropdownMenuItem>
      <DropdownMenuItem v-if="studioPath" as-child><RouterLink :to="studioPath">{{ t('navigation.boardStudio') }}</RouterLink></DropdownMenuItem>
      <DropdownMenuItem v-if="platformAdmin" as-child><RouterLink to="/admin/boards">{{ t('navigation.admin') }}</RouterLink></DropdownMenuItem>
      <DropdownMenuSeparator />
      <div class="flex items-center justify-between gap-2 px-2 py-1.5 md:hidden">
        <span class="text-xs text-muted-foreground">{{ t('common.language') }}</span>
        <LocaleSwitcher />
      </div>
      <DropdownMenuSeparator class="md:hidden" />
      <DropdownMenuItem @select="emit('signOut')">{{ t('auth.signOut') }}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
