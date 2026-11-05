# دفتر (Daftar)

تطبيق desktop خفيف لحفظ الروابط والحسابات والاجتماعات والملاحظات والمصروفات. بياناتك مشفرة وبتفضل على جهازك بس.

## التثبيت

شغّل `Daftar-Setup.exe`. مش محتاج صلاحيات Admin ولا أي برامج تانية.

البيانات بتتحفظ في `%LOCALAPPDATA%\Daftar`، وإلغاء التثبيت مش بيمسحها. لنقلها لجهاز تاني استخدم النسخة الاحتياطية المشفرة.

## التطوير

المتطلبات: Node.js و Rust و MSVC Build Tools.

```bash
npm install
npx tauri build
```

الـ installer بيطلع في `src-tauri/target/release/bundle/nsis/`.

```bash
npm test
```

```bash
cd src-tauri && cargo build && cd .. && npm run e2e
```

- `src-tauri/core`: التشفير والتخزين وقواعد البيانات، من غير أي اعتماد على الواجهة.
- `src-tauri/src`: أوامر Tauri اللي الواجهة بتكلمها.
- ملفات الواجهة في جذر المشروع، و`scripts/prepare-ui.cjs` بيحدد اللي بيدخل التطبيق منها.

خطة العمل وحالتها في [PLAN.md](PLAN.md).
