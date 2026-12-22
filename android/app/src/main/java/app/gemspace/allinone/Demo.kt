package app.gemspace.allinone

import android.graphics.Color

/**
 * Debug builds only: made-up accounts, chats and messages, so the UI can be screenshotted on an
 * emulator without Gem Space logins (.github/workflows/ui-shots.yml, `--es demo 1 --es screen <name>`).
 * Nothing here is used by the release APK.
 */
object Demo {
    fun fill(store: Store, chats: MutableMap<String, List<ChatRow>>, feed: Feed, unread: MutableMap<String, Int>, attention: MutableSet<String>, kind: String) {
        store.accounts.clear(); store.groups.list.clear(); store.groups.current = ""; store.labels.clear(); store.chatLabels.clear()
        store.meta.notes.clear(); store.meta.chatStatus.clear(); store.meta.reminders.clear(); store.meta.templates.clear()
        if (store.meta.statuses.isEmpty()) store.meta.statuses += ChatMeta.defaultStatuses()
        store.active = null
        if (kind == "empty") return
        if (kind == "many" || kind == "nochats") { many(store, chats, feed, unread, kind == "nochats"); return }
        fun acc(id: String, name: String, c: String, pinned: Boolean = false) = Account(id, name, Color.parseColor(c), pinned)
        store.accounts += listOf(
            acc("a1", "Продажи", "#3aa0ff", true), acc("a2", "Поддержка", "#26a69a"), acc("a3", "Опт", "#7e57c2"),
            acc("a4", "Магазин", "#ffa726"), acc("a5", "Доставка", "#ef5350"), acc("a6", "Анна К.", "#ec407a"), acc("a7", "Склад", "#66bb6a"),
        )
        // made-up profile pictures, as a page sends them (shared/chats.js): a small JPEG as a data URL
        mapOf(
            "a1" to "data:image/jpeg;base64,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",
            "a2" to "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwQDAwQEBAQFBQQFBwsHBwYGBw4KCggLEA4RERAOEA8SFBoWEhMYEw8QFh8XGBsbHR0dERYgIh8cIhocHRz/2wBDAQUFBQcGBw0HBw0cEhASHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBz/wAARCABgAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3jzfejzfeqXmUeZX3PKfm1y75vvR5vvVLzKPMo5QuXfN96PN96pebjvWPqHjDQtKbbe6vZQNnGJJgDmk0o6tjinJ2irnS+b70eb71zFj4z0DU32Wes2M79NqTKTW0JQRkEYojaWqYSTjpJWLvm+9Hm+9UvMo8ynyiuXfN96PN96peZR5lHKFyl5vvR5vvVLzfejzfeunlMrl3zfeuW8fePrLwBoTaneK0rFtkUKnBkatzzfevmP8Aad1V59c0jTwzeXDAZSvbLHr+lcePrPD0HUjud2XYdYnERpy26nP+Pfj14g8XE29g76Xp5GDHC3zv9WrymWaSdy8sjSOeSznJNMor46rWqVpc1R3PuqOHp0I8tNWQ6OR4mDRsyMOQVODXqHw++OOv+DriKG8nk1HSs4aGVsso9VJry2ilSrTpS5oOzHWoU60eSoro/Q3w54msvFOj22qafLvtp1yPVT3B961fN96+V/2afFM1tq99oEj5t7iMzxqT91x1x+FfTfm+9fZ4Kv8AWaKqdep8Hj8N9Vrul06ehd833o833ql5vvR5vvXXynFcp+bR5tUvN96PN966OUzuXfNr5h/aTtWXxPpl0T8ktttHHQg//Xr6R833rjPiP8Oz8R9HW2tZI49TtiZIGfofVT9a8vOaaeDnJ9NfuPWySbWNhFddPvPE/wBnXw5aeIfHUi31rFc2lvbO7RzJuUk4Ar6v/wCFdeE/+he03/vwK5D4J/CuT4c6VdSag0UmrXhHmGM5CKOig16rX5NjMRz1W4PQ/XsHh+SklNanM/8ACuvCf/Qvab/34FH/AArrwn/0L2m/9+BXTUVy+0n3Z1ezh2RxZ8J6HoWoC40/SrS2mK4DxRhSB35q35tWdekCzxrnnbWT5vvX7BkLc8vpSlvb/gH4zxBFQzGtGL0v/wAEu+bR5tUvN96PN969flPHuUvN96PN96p+bR5tdHKZXLnm+9WtPvfs13FIT8oOD9KyfNo82sq2HjWpypT2krP5mtCvKjUjVhvFpr5HpysHUMpyDyDS1x2ieIRa4guSTD/C392uuimjmQPG4ZTyCDX4vm2UV8srOnVXuvZ9H/we6P2vKc3oZnRVSk/eW66r/gdmPoJABJ4ApryJGpZ2Cgdya5TWvEazKYLRjsPDP6+wqcryqvmVZU6K06vois0zWhltF1Kz16Lqytqt8Lm9kdT8o4FUvN96p+bR5tftOGwscPSjRhtFJfcfimJxM8RWlWnvJt/eXPN96PN96p+bR5tbcphcpebR5tUvN96PN966OUzuXfNrsPBXw81fxrMGtk8mxU4e5kHyj6epqb4U/D+Txvq3nXCsuk2pBmbpvPZRX1dZWNvp1tHbWsKQwRjCogwBXz2b5wsI/Y0dZ/l/wT6HKMmeKXtq2kPz/wCAcJ4e+DfhzRVR7iA31yOrzn5c+y155rPgfXBrF6bLSphbGVvL8sYG3PGK+hqK+Ex/Pj7e3m3Y+8wHs8Bf2EErnzlZeB/EDX1sZ9KnMQkXfuGRjPNen698IPDWtozJa/YrgjiS3OAD9Old9RSwEZ4Ft0JtXHj3DHJKvBOx8l+OPhpq/gx2mdftOnE8XMY4H+8O1cP5tfc9zbQ3kDwTxJLC4wyOMgivlv4vfDpvB+of2hYIf7IuW4HXym/u/T0r7rKM5+syVGvpLo+//BPhM3yX6svbUNY9V2/4B555tHm1S833o833r6PlPnLlLzakgD3E0cMYzJIwVR6k1nebXZ/CmwGr/EDQ7dlDIJhIwJ7LzWleSpUpVH0Tf3DoQdWpGmurSPrzwJ4ah8KeGLDT40CyBA8xH8Tkcmukoor8kq1JVZuct3qfq9KnGnBQjsgoooqCwooooAKxvFWgW/ifQb3TLhAyzRkLn+Fux/OtmiqhOUJKcd0TOCnFxlsz4Cv7eXTr65tJhiWCRo2HuDiq3m12/wAb7AaX8RtUVVCpPtmAH+0Oa8782v1rCz9vRhV/mSZ+U4mn7GtOl2bR/9k=",
            "a4" to "data:image/jpeg;base64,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",
            "a6" to "data:image/jpeg;base64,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"
        ).forEach { (id, v) -> store.find(id)?.avatar = v }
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

    /** 30 accounts with long names and long chats (or with no chats at all): what breaks a layout first. */
    private fun many(store: Store, chats: MutableMap<String, List<ChatRow>>, feed: Feed, unread: MutableMap<String, Int>, noChats: Boolean) {
        val colors = listOf("#3aa0ff", "#26a69a", "#ffa726", "#ef5350")
        repeat(30) { i ->
            store.accounts += Account("m$i", if (i % 4 == 1) "Оптовый отдел продаж по Северо-Западному региону" else "Аккаунт ${i + 1}", Color.parseColor(colors[i % 4]), i == 2)
        }
        store.active = "m1"
        if (noChats) return
        val long = "Константинопольский Александр Владимирович, закупки"
        val text = "Очень длинное сообщение без остановки ".repeat(4).trim()
        repeat(6) { i ->
            unread["m$i"] = if (i == 1) 1240 else 3
            chats["m$i"] = listOf(ChatRow(long, "12:41", text, if (i == 1) 1240 else 3), ChatRow("Рабочий чат $i", "Вчера", "Ок", 0))
        }
        feed.push("m1", long, text, "", System.currentTimeMillis())
        store.labels += Label("l1", "Очень длинная метка для клиента", Color.parseColor("#ffa726"))
        store.chatLabels["m0|$long"] = mutableListOf("l1")
        store.meta.chatStatus["m0|$long"] = store.meta.statuses[1].id
        store.meta.notes["m0|$long"] = "Очень длинная заметка о том, когда звонить и какая у клиента скидка"
        store.meta.reminders["m0|$long"] = System.currentTimeMillis() + 20 * 3_600_000L
    }
}
