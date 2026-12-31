import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import BaseCard from "./components/BaseCard.vue";
import "./styles.css";
import BoardView from "./views/BoardView.vue";

const router = createRouter({
  history: createWebHistory(),
  routes: [{ path: "/:rest(.*)*", component: BoardView }],
});

createApp(App).component("BaseCard", BaseCard).use(router).mount("#app");
