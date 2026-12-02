import type { ErrorCode } from "./messaging.ts";

export const BRAND = "Kinopoisk KI";

export const ERROR_TEXT: Record<ErrorCode, string> = {
    "invalid-request": "Не удалось выполнить запрос. Обнови страницу.",
    "binding-conflict": "Псевдоним уже привязан к другому ID. Привязку можно удалить в настройках расширения.",
    "storage-blocked": "Обновление базы заблокировано. Закрой другие вкладки Kinopoisk KI и повтори.",
    "storage-full": "Для записи в локальную базу не хватает места.",
    "storage-unavailable": "Локальная база Kinopoisk KI недоступна.",
    "invalid-file": "Не удалось прочитать список оценок из файла JSON.",
    "wrong-profile": "Этот файл содержит оценки другого профиля.",
    "empty-collection": "Сначала загрузи оценки этого профиля.",
    "changed-list": "Список оценок изменился или его разметка не распознана. Попробуй загрузить его заново.",
    "rate-limit": "Кинопоиск ограничил частоту запросов. Продолжи позже.",
    busy: "Синхронизация этого профиля уже идёт в другой вкладке.",
};
