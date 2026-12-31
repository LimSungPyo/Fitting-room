<script setup lang="ts">
import { ref } from "vue";
import BaseButton from "@/components/BaseButton.vue";

const posts = ref([
  { id: 1, title: "점검 안내", mine: true },
  { id: 2, title: "회의실 변경", mine: false },
]);
const editing = ref(false);
</script>

<template>
  <main>
    <div class="toolbar">
      <button class="board-button" @click="editing = !editing">편집</button>
      <button class="board-button">새로고침</button>
      <button class="icon" aria-label="설정">⚙</button>
      <BaseButton>글쓰기</BaseButton>
      <BaseButton variant="outline">내보내기</BaseButton>
    </div>

    <p v-if="editing">편집 중입니다.</p>
    <!-- 평소에 보이는 버튼 -->
    <BaseButton v-else variant="outline">임시 저장</BaseButton>

    <BaseCard title="글 목록">
      <ul>
        <li v-for="post in posts" :key="post.id">
          {{ post.title }}
          <button v-if="post.mine" class="link">{{ post.title }} 수정</button>
          <span v-else>읽기 전용</span>
        </li>
      </ul>
      <template #actions>
        <BaseButton variant="outline">더 보기</BaseButton>
        <BaseButton variant="danger">모두 삭제</BaseButton>
      </template>
    </BaseCard>
  </main>
</template>

<style scoped>
.toolbar {
  display: flex;
  gap: 8px;
  padding: 16px;
}

.icon {
  width: 32px;
  height: 32px;
  padding: 0;
}

.link {
  border: 0;
  background: none;
  color: var(--board-primary);
}
</style>
