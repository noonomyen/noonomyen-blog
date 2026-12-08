---
title: SECPlayground BloodyXmas Month 2026 Write-ups
published: 2026-12-08
description: "Write-ups BloodyXmas Month 2026 ประจำสัปดาห์"
image: "images/0.png"
tags: ["CTF Writeup", "Don't Know Everything Team", "SECPlayground", "BloodyXmas Month", "2026"]
category: "CTF Writeup"
draft: false
lang: "th"
---

# Challenges

- **[Week 1 - Simple ACL](#week-1---simple-acl)** (Half Year Event CTF 2024)

## Week 1 - Simple ACL

![1.png](images/1.png)

เป้าหมายคือ เข้าหน้า `/admin` แล้วจะได้รับ flag

เราเริ่มจากดูว่า server จะตอบอะไรหาก request ผ่าน proxy pass

![2.png](images/2.png)

reverse proxy คือ nginx และ backend คือ express.js

เมื่อหาข้อมูลจาก config ที่ได้มาเราจะพบว่าเข้ากันได้พอดีกับ [rafaxlabs.com/articles/exploiting-http-parsers-inconsistencies](https://rafaxlabs.com/articles/exploiting-http-parsers-inconsistencies/)

ซึ่งสามารถนำวิธีมาใช้ได้เลย โดยการแทรก raw byte NBSP (`A0`) เข้าไป

![3.png](images/3.png)

Flag: `web{e4760dc0ad8a221641cdd17611adbf19}`

แล้วมันเกิดอะไรขึ้นกันแน่?

nginx มองว่า `0xA0` หรือ non-breaking space (NBSP) เป็นส่วนหนึ่งของ URI ทำให้ `/admin<0xA0>` ไม่เข้าเงื่อนไข ACL deny `/admin` และ `/admin/` แล้วส่งต่อ request ไปยัง proxy pass

ในด้านของ express.js เองนั้นปัญหาไม่ได้เกิดจาก express.js โดยตรง แต่เกิดจาก dependency ที่ lib ใน express.js ไปเรียกใช้งานอย่าง parseurl ที่มี function อย่าง `fastparse` โดยการทำงานของมันก็คือ หากมันไม่ซับซ้อน กล่าวคือ ไม่มี char แปลกๆ มันจะทำการ parse แยกส่วนด้วยตัวเอง แต่หากมีมันจะใช้ `url.parse` (`node:url`) ซึ่งเป็น built-in module ของ node.js ในการ parsing แทน

[index.js#L122](https://github.com/pillarjs/parseurl/blob/1.3.3/index.js#L122)

![4.png](images/4.png)

ในด้านของ `node:url` เอง ใช้การ `url.parse` จะถูก string trim เสมอ ซึ่งมองว่า NBSP เป็น whitespace ถูกลบไปโดยอัตโนมัติ และผลที่ได้กลับมาคือ pathname `/admin` เดิมส่งกลับไปที่ router ซึ่ง match และเรียกใช้งาน `/admin` ได้ในที่สุด

[lib/url.js#L185](https://github.com/nodejs/node/blob/v20.19.1/lib/url.js#L185)

![5.png](images/5.png)

chain นี้มีผลใน node.js version ตํ่ากว่า `20.19.2` เนื่องจากใน version นี้ llhttp (HTTP parser) ถูกแก้ไขให้ตรวจสอบเข้มงวดขึ้น ทำให้ request ที่เข้ามาโดน reject ก่อนที่จะถึง url parser บน runtime นี้
