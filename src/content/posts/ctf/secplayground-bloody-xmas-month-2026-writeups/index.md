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
- **[Week 3 - Predictable Name](#week-3---predictable-name)** (KMUTT Event CTF 2025)

## Week 1 - Simple ACL

*We protect our admin panel with an Nginx reverse proxy. Every request goes to the app on port 3000, except /admin, which is blocked:*

```nginx
location / {
    proxy_pass http://localhost:3000;
}
location = /admin {
    deny all;
}
location = /admin/ {
    deny all;
}
```

*Your goal: find a way past the ACL and reach /admin.* \
*Flag format: `web{...}`*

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

## Week 3 - Predictable Name

*Our red team intercepted encrypted communications from a covert operation. They used a custom encryption algorithm, claiming it's "custom = secure" 🤦‍♂️.*

*All we know is that the developers wrote their own random number generator and used it to mask the flag. Your task is to recover the original flag from the ciphertext.*

*Flag format: crypto{...}*

ได้ไฟล์ `encrypt.py` และ `output.txt` มา

```py
import random

def lcg(seed):
    a = 1103515245
    c = 12345
    m = 2**31
    while True:
        seed = (a * seed + c) % m
        yield seed & 0xFF

def encrypt(seed, plaintext):
    keystream = lcg(seed)
    return bytes([p ^ next(keystream) for p in plaintext])

if __name__ == "__main__":
    FLAG = b"REDACTED"
    seed = REDACTED  # Hardcoded 16-bit seed
    ciphertext = encrypt(seed, FLAG)
    with open("output.txt", "wb") as f:
        f.write(ciphertext)
    print(f"[+] Seed used: {seed}")
```

ไม่มีอะไรซับซ้อน เพียงแค่ decrypt ก็เท่านั้น แล้วเราต้องทำไรละ?

เริ่มจากแกะ `encrypt` function จากที่เห็น เราจะเห็นว่าจริงๆแล้วมันคือ XOR ที่ key มาจาก iteration ของ function `lcg`

[LCG (Linear congruential generator)](https://en.wikipedia.org/wiki/Linear_congruential_generator) คือ algorithm yield เลข sequence จากค่าเริ่มต้นที่เรียกว่า seed สรุปสั้นๆก็คือ ตราบใดที่ใช้ seed เดิม seq ลำดับเดิม เราจะได้เลขเดิมเสมอ

กลับมาที่ function `encrypt` ของเรา ด้วยคุณสมบัติ XOR ที่ `A XOR B = C` แล้ว `A = B XOR C` ทำให้ function นี้มีคุณสมบัติเป็น decrypt function ไปเอง

สรุปก็คือ เรามี output ของ function เราไม่รู้ seed และ flag ก่อน encrypt แต่ๆ seed ดูเหมือนจะถูกสุ่มมาจากเลขแค่ 16 bit เท่านั้นเอง แทนได้ 65536 ค่า ซึ่งชิวๆ

ดังนั้น สิ่งที่เราต้องทำจริงๆคือ brute force อย่างเดียว แค่เราจะตรวจสอบว่า seed ไหนใช้ถอดแล้วได้ flag จริงๆออกมา? ซึ่ง flag ก็ต้องมี format เราก็เห็นแล้วว่ามันคือ `crypto`

งั้นเราก็แค่ check string contains

![6.png](./images/6.png)

Flag: `crypto{lcg_3ncRy710n_chall3ng3}`
