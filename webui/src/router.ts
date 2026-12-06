import { createRouter, createWebHashHistory } from 'vue-router'
import SearchView from './views/SearchView.vue'
import LikesView from './views/LikesView.vue'
import FavoritesView from './views/FavoritesView.vue'
import PlaylistsView from './views/PlaylistsView.vue'
import PlaylistDetailView from './views/PlaylistDetailView.vue'
import QueueView from './views/QueueView.vue'
import HistoryView from './views/HistoryView.vue'
import LyricsView from './views/LyricsView.vue'
import ThemesView from './views/ThemesView.vue'
import WebSpeakInfoView from './views/WebSpeakInfoView.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/search' },
    { path: '/search', component: SearchView },
    { path: '/likes', component: LikesView },
    { path: '/favorites', component: FavoritesView },
    { path: '/playlists', component: PlaylistsView },
    { path: '/playlist/:id', component: PlaylistDetailView },
    { path: '/queue', component: QueueView },
    { path: '/history', component: HistoryView },
    { path: '/settings', component: WebSpeakInfoView },
    { path: '/login', redirect: '/settings' },
    { path: '/change-password', redirect: '/settings' },
    { path: '/setup', redirect: '/settings' },
    { path: '/cookie', redirect: '/settings' },
    { path: '/themes', component: ThemesView },
    { path: '/lyrics', name: 'lyrics', component: LyricsView },
  ],
})
