package app.gemspace.allinone

import android.graphics.Color

/**
 * Debug builds only: made-up accounts, chats and messages, so the UI can be screenshotted on an
 * emulator without Gem Space logins (.github/workflows/ui-shots.yml, `--es demo 1 --es screen <name>`).
 * Nothing here is used by the release APK.
 */
object Demo {
    fun fill(store: Store, chats: MutableMap<String, List<ChatRow>>, feed: Feed, unread: MutableMap<String, Int>, attention: MutableSet<String>, empty: Boolean) {
        store.accounts.clear(); store.labels.clear(); store.chatLabels.clear()
        store.meta.notes.clear(); store.meta.chatStatus.clear(); store.meta.reminders.clear(); store.meta.templates.clear()
        if (store.meta.statuses.isEmpty()) store.meta.statuses += ChatMeta.defaultStatuses()
        store.active = null
        if (empty) return
        fun acc(id: String, name: String, c: String, pinned: Boolean = false) = Account(id, name, Color.parseColor(c), pinned)
        store.accounts += listOf(
            acc("a1", "Продажи", "#3aa0ff", true), acc("a2", "Поддержка", "#26a69a"), acc("a3", "Опт", "#7e57c2"),
            acc("a4", "Магазин", "#ffa726"), acc("a5", "Доставка", "#ef5350"), acc("a6", "Анна К.", "#ec407a"), acc("a7", "Склад", "#66bb6a"),
        )
        store.active = "a1"
        unread.putAll(mapOf("a1" to 4, "a2" to 12, "a4" to 2, "a7" to 1))
        attention += "a3"
        chats["a1"] = listOf(
            ChatRow("Ирина Морозова", "12:41", "Счёт получила, оплачу сегодня 👍", 2),
            ChatRow("Кафе «Терраса»", "12:18", "Можно перенести доставку на среду?", 1),
            ChatRow("Лиза", "Вчера", "Хорошо, договорились", 0),
            ChatRow("Бухгалтерия", "Пн", "📄 Акт сверки за октябрь.pdf", 0),
        )
        chats["a2"] = listOf(
            ChatRow("Денис Карпов", "12:42", "Добрый вечер! Когда будет возврат по заказу 2231?", 3),
            ChatRow("Светлана", "12:36", "Не приходит код подтверждения, что делать?", 1),
            ChatRow("Павел", "12:11", "Фото брака прикрепил, посмотрите", 0),
            ChatRow("Gem Space", "09:30", "Новый вход в аккаунт с устройства Windows", 0),
        )
        chats["a3"] = listOf(
            ChatRow("Опт: заявки", "12:40", "Марк: Нужно 40 коробок к пятнице, успеете?", 5),
            ChatRow("Марк", "Вчера", "Скинул прайс на декабрь", 0),
        )
        chats["a4"] = listOf(
            ChatRow("Ольга", "12:33", "Спасибо, всё пришло! Оставлю отзыв", 0),
            ChatRow("Сергей Лебедев", "11:02", "📷 Фото", 0),
        )
        chats["a7"] = listOf(ChatRow("Склад, смена 2", "12:28", "Паллеты на утро собраны, ждём машину", 1))
        val now = System.currentTimeMillis()
        listOf(
            Triple("a2", "Павел", "Фото брака прикрепил, посмотрите") to 31,
            Triple("a1", "Кафе «Терраса»", "Можно перенести доставку на среду?") to 23,
            Triple("a7", "Склад, смена 2", "Паллеты на утро собраны, ждём машину") to 14,
            Triple("a4", "Ольга", "Спасибо, всё пришло! Оставлю отзыв") to 9,
            Triple("a2", "Светлана", "Не приходит код подтверждения, что делать?") to 6,
            Triple("a3", "Опт: заявки", "Марк: Нужно 40 коробок к пятнице, успеете?") to 2,
            Triple("a1", "Ирина Морозова", "Счёт получила, оплачу сегодня 👍") to 1,
            Triple("a2", "Денис Карпов", "Добрый вечер! Когда будет возврат по заказу 2231?") to 0,
        ).forEach { (m, min) -> feed.push(m.first, m.second, m.third, "", now - min * 60_000L) }
        store.labels += listOf(Label("l1", "Клиенты", Color.parseColor("#26a69a")), Label("l2", "Ждут оплату", Color.parseColor("#ffa726")))
        store.chatLabels.putAll(mapOf(
            "a1|Ирина Морозова" to mutableListOf("l2"), "a2|Денис Карпов" to mutableListOf("l1"),
            "a1|Кафе «Терраса»" to mutableListOf("l1", "l2"), "a3|Опт: заявки" to mutableListOf("l1"),
        ))
        val st = store.meta.statuses.map { it.id }
        if (st.size >= 3) store.meta.chatStatus.putAll(mapOf(
            "a2|Денис Карпов" to st[0], "a2|Светлана" to st[0], "a1|Ирина Морозова" to st[1], "a2|Павел" to st[1], "a4|Ольга" to st[2], "a1|Лиза" to st[2],
        ))
        store.meta.notes["a1|Ирина Морозова"] = "Оптовик, скидка 10%. Звонить после 15:00."
        store.meta.notes["a3|Опт: заявки"] = "Марк отвечает за закупки"
        store.meta.reminders["a2|Павел"] = now - 5 * 60_000L
        store.meta.reminders["a1|Ирина Морозова"] = now + 20 * 3_600_000L
        store.meta.templates += listOf(
            Template("t1", "Приветствие", "Здравствуйте, {имя}! Чем могу помочь?"),
            Template("t2", "Счёт отправлен", "{имя}, счёт отправил. Проверьте, пожалуйста, и напишите, если будут вопросы."),
            Template("t3", "Возврат оформлен", "Возврат оформили, деньги придут на карту за 3–5 рабочих дней."),
            Template("t4", "Спасибо за заказ", "Спасибо за заказ, {имя}! Как только отправим, пришлю номер для отслеживания."),
        )
    }
}
