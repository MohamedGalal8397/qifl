# قفل (Qifl)، اسمه القديم دفتر

خزنة desktop خفيفة على Windows: الحسابات والباسوردات، والملاحظات الآمنة (أكواد الاسترداد، مفاتيح API، الرخص)، والفواتير والمصروفات. متشفّرة (AES-256-GCM بمفتاح من Argon2id) وبتفضل على جهازك بس.

الشغل اليومي (الروابط، الاجتماعات، المهام، الـ queries، الـ deploys) مكانه [مسار](../../04-ideas/khotta). الربط معاه اختياري ومن الإعدادات، ومفيش سر بيطلع لمسار أبدًا.

## التثبيت

- **الأسهل:** نزّل `Qifl_x.y.z_x64-setup.exe` من [Releases](https://github.com/MohamedGalal8397/qifl/releases) وشغّله.
- **من الكود:** نزّل المشروع (**Code ← Download ZIP**، وفكّه) ودوس دبل كليك على **`install.bat`**: بيبني قفل من الكود اللي في الفولدر ويشغّل الـ installer الجديد. محتاج Node.js و Rust و Visual Studio C++ Build Tools؛ لو ناقص حاجة بيخيّرك تسطّبها بـ `winget` أو ينزّل الـ installer الجاهز من GitHub بدل الـ build. لو `install.bat` لوحده من غير الكود، بينزّل الـ installer الجاهز.

الـ installer مش محتاج صلاحيات Admin، وبيتسطّب فوق النسخة القديمة من غير ما يلمس الخزنة.

البيانات بتتحفظ في `%LOCALAPPDATA%\Daftar`، وإلغاء التثبيت مش بيمسحها. لنقلها لجهاز تاني استخدم النسخة الاحتياطية المشفرة.

## الاستخدام

- شاشة واحدة: الـ launcher على الجنب بيفتح الشاشات في النص، والكروت الجانبية فيها المفضلة والفواتير الجاية والأمان. `Esc` بيرجع للرئيسية.
- `Ctrl+K` دوّر أو افتح أي حساب أو شاشة · `Ctrl+L` اقفل · `Ctrl+Alt+D` سجّل بسرعة من أي مكان · `Alt+Shift+P` خصوصية الصفحة.
- لينكات `qifl://item/<id>` و `qifl://pay/<id>` و `qifl://new` بتفتح العنصر هنا (بعد تفعيلها من الإعدادات ← الربط مع مسار).

## التطوير

المتطلبات: Node.js و Rust و MSVC Build Tools.

```bash
npm install
npx tauri build
```

الـ installer بيطلع في `src-tauri/target/release/bundle/nsis/`.

```bash
npm test          # model.js + اختبارات Rust
npm run audit     # npm audit و cargo audit (محتاج نت)
```

- `src-tauri/core`: التشفير والتخزين وقواعد البيانات والـ export لمسار، من غير أي اعتماد على الواجهة.
- `src-tauri/src`: أوامر Tauri، والقفل مع Windows، ولينكات `qifl://`، والكلام مع مسار على `127.0.0.1` بس.
- الواجهة في جذر المشروع: `model.js` (القواعد، بتتختبر في Node)، `ui.js` (الأدوات المشتركة)، `views-*.js` (الشاشات)، `app.js` (شاشة القفل والـ desk). `scripts/prepare-ui.cjs` بيحدد اللي بيدخل التطبيق منها.

خطة العمل وحالتها في [PLAN.md](PLAN.md).
