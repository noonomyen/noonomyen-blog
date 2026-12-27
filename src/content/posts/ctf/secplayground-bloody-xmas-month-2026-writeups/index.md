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
- **[Week 4 - North Pole](#week-4---north-pole)** (XMas Event CTF 2025)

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

## Week 4 - North Pole

*The elves at the North Pole are closing out this year's great gift ledger on Santa's official gift-sending site. Get into the site and find the flag.*

*Challenge: the site is the Link below* \
*Flag format: `flag{...}`*

![7.png](./images/7.png)

คิดอะไรไม่ออกหาอะไรไม่เจอก็ fuzz ซะสิ

![8.png](./images/8.png)

นั้นไง `index.bak`

![9.png](./images/9.png)

อะ

![10.png](./images/10.png)

แต่ก็ติด CORS หว่า, งั้นลอง bypass สิ

![11.png](./images/11.png)

ก็ยังไม่ได้ ใช้ timestamp ส่งช้าไปไม่ได้

ใช้ proxy match / replace แก้

![12.png](./images/12.png)

![13.png](./images/13.png)

มันยังไงนิ

<details>
<summary><b>source client-proof.js</b></summary>

```js
const CLIENT_SALT = "Xmas@2025";

// SHA-256 fallback for non-secure contexts
async function sha256(message) {
    // Try native crypto.subtle first (requires HTTPS or localhost)
    if (window.crypto && window.crypto.subtle) {
        const encoder = new TextEncoder();
        const data = encoder.encode(message);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }

    // Fallback: pure JS SHA-256 implementation
    function rightRotate(value, amount) {
        return (value >>> amount) | (value << (32 - amount));
    }

    const mathPow = Math.pow;
    const maxWord = mathPow(2, 32);
    let result = '';
    const words = [];
    const asciiBitLength = message.length * 8;

    let hash = [];
    const k = [];
    let primeCounter = 0;

    const isComposite = {};
    for (let candidate = 2; primeCounter < 64; candidate++) {
        if (!isComposite[candidate]) {
            for (let i = 0; i < 2; i++) {
                const list = i ? k : hash;
                if (primeCounter < 8 || i) {
                    list[primeCounter] = (mathPow(candidate, i ? 1/3 : 0.5) * maxWord) | 0;
                }
            }
            primeCounter++;
            for (let q = candidate * candidate; q < 256; q += candidate) {
                isComposite[q] = true;
            }
        }
    }

    message += '\x80';
    while (message.length % 64 - 56) message += '\x00';
    for (let i = 0; i < message.length; i++) {
        const j = message.charCodeAt(i);
        if (j >> 8) return;
        words[i >> 2] |= j << ((3 - i) % 4) * 8;
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;

    for (let j = 0; j < words.length;) {
        const w = words.slice(j, j += 16);
        const oldHash = hash.slice(0);
        hash = hash.slice(0, 8);

        for (let i = 0; i < 64; i++) {
            const w15 = w[i - 15], w2 = w[i - 2];
            const a = hash[0], e = hash[4];
            const temp1 = hash[7]
                + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25))
                + ((e & hash[5]) ^ ((~e) & hash[6]))
                + k[i]
                + (w[i] = (i < 16) ? w[i] : (
                    w[i - 16]
                    + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3))
                    + w[i - 7]
                    + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
                ) | 0);
            const temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22))
                + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));

            hash = [(temp1 + temp2) | 0].concat(hash);
            hash[4] = (hash[4] + temp1) | 0;
        }

        for (let i = 0; i < 8; i++) {
            hash[i] = (hash[i] + oldHash[i]) | 0;
        }
    }

    for (let i = 0; i < 8; i++) {
        for (let j = 3; j + 1; j--) {
            const b = (hash[i] >> (j * 8)) & 255;
            result += ((b < 16) ? '0' : '') + b.toString(16);
        }
    }
    return result;
}

async function generateProof(key, timestamp) {
    const proofString = CLIENT_SALT + timestamp.toString() + key;
    return await sha256(proofString);
}

async function sendGift() {
    const keyInput = document.getElementById("key");
    const resultDisplay = document.getElementById("result");
    const key = keyInput ? keyInput.value : '';

    if (!key) {
        resultDisplay.innerText = "🔑 Please enter the Secret Key first.";
        resultDisplay.style.color = "#ff4500";
        return;
    }

    const timestamp = Date.now();
    const proofHash = await generateProof(key, timestamp);

    resultDisplay.innerText = "✨ Sending gift to Santa...";
    resultDisplay.style.color = "#ffd700";

    fetch("api.php", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Origin": window.location.origin,
            "X-SANTA-PROOF": proofHash
        },
        body: JSON.stringify({
            key: key,
            message: "Merry Christmas Santa!",
            timestamp: timestamp
        })
    })
    .then(r => {
        resultDisplay.style.color = r.ok ? "#00ff00" : "#ff4500";
        return r.text().then(t => {
            resultDisplay.innerText = t;
            if (!r.ok) {
                resultDisplay.innerText += `\n(Ho Ho ho ho)`;
            }
        });
    })
    .catch(() => {
        resultDisplay.style.color = "#ff4500";
        resultDisplay.innerText = `🌐 Network Error: Could not reach the North Pole server.`;
    });
}

document.getElementById('gift-box').addEventListener('click', () => {
    document.getElementById('form').style.display = 'block';
    document.getElementById('gift-box').style.display = 'none';
});
```

</details>

เราต้องมาแกะดูว่า client ทำอะไรก่อนส่งไป server ซึ่งมันคือ proof ง่าย ๆ ที่เอา `CLIENT_SALT` + `timestamp` + `key` มาต่อกันแล้ว sha256

```js
async function generateProof(key, timestamp) {
    const proofString = CLIENT_SALT + timestamp.toString() + key;
    return await sha256(proofString);
}
```

ความต่างคือ `sha256` เป็น function ที่ impl เองมาใน `client-proof.js` ไม่ได้ใช้ `crypto.subtle` (เพราะเป็นเว็บเลยเข้า fallback)

ดังนั้น ถ้าเราใช้ hash จากที่อื่นที่มันน่าเชื่อถือกว่าจะเป็นยังไง

![14.png](./images/14.png)

ได้ ลองเทียบกันสิ

![15.png](./images/15.png)

ไม่ตรงแฮะ พอดูแล้ว hash ไม่ตรงกัน

หลังจากหาสาเหตุสักพักก็พบว่า ใน code ช่วง loop ขั้น sieve ของ prime ตัวที่เพิ่งเจอ

```js
primeCounter++;
for (let q = candidate * candidate; q < 256; q += candidate) {
    isComposite[q] = true;
}
```

เมื่อเราแก้ค่า `q < 256` เป็น `q < 313` แล้ว พบว่า hash ถูกต้อง สรุปก็คือ

![16.png](./images/16.png)

![17.png](./images/17.png)

มันได้

Flag: `flag{yLHtHdssadPHXexg}`

แล้วมันเกิดอะไรขึ้น ณ code บรรทัดนั้น?

ขอบ `q < 256` มันน้อยไป คือเราต้องได้ prime 64 ตัว ตัวสุดท้ายคือ 311 แต่ sieve mark composite แค่ `< 256` -> composite ช่วง 256..311 เลยไม่ถูก mark -> โดนนับเป็น prime -> ตาราง k ผิด -> hash/proof ผิด

ซึ่งเรา search ไปเจอ code ที่ดูคล้าย ๆ กัน

![18.png](./images/18.png)

[geraintluff/sha256/sha256.js](https://github.com/geraintluff/sha256/blob/2e75ec993df54ba151885e0dcf7974ab6bca055e/sha256.js)

ซึ่งจะสังเกตว่า เขาตั้งค่าขอบไว้ 313 ในขณะที่ code ใน `client-proof.js` ใช้ 256

![19.png](./images/19.png)

---

จบจบกันไปสำหรับ BloodyXmas Month 2026 ผมพลาด week ที่ 2 เพราะลืม งือออ เอาเถอะแล้วเจอกันไหม eheh
