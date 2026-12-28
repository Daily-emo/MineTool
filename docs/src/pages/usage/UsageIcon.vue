<template>
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
    stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>

<script setup>
defineProps({ name: { type: String, required: true } })
const paths = {
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18',
  refresh: 'M20 4v6h-6m-10 10v-6h6M4 9a8.3 8.3 0 0 1 14-3l2 4M4 14l2 4a8.3 8.3 0 0 0 14-3',
  requests: 'M2 12h5l3-9 4 18 3-9h5',
  passed: 'M12 2 3.8 5.5v5.8Q3.8 18 12 22q8.2-4 8.2-10.7V5.5ZM8.5 12l2.4 2.5 4.8-5.2',
  blocked: 'M12 2 3.8 5.5v5.8Q3.8 18 12 22q8.2-4 8.2-10.7V5.5ZM9 9l6 6m0-6-6 6',
  downloads: 'M12 3v12m-5-5 5 5 5-5M4 15v3q0 2 2 2h12q2 0 2-2v-3',
  bars: 'M4 3v18h17M8 7h12M8 12h8m-8 5h5',
  shield: 'M12 2 3.8 5.5v5.8Q3.8 18 12 22q8.2-4 8.2-10.7V5.5ZM12 8v5m0 3h.01',
  info: 'M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0ZM12 11v5m0-9h.01',
  alert: 'M10.2 4a2.1 2.1 0 0 1 3.6 0l8 14a2 2 0 0 1-1.8 3H4a2 2 0 0 1-1.8-3ZM12 9v4m0 3h.01',
  chevron: 'm6 9 6 6 6-6'
}
</script>
