# دفتر

## Productivity and security update

Meetings now support daily schedules and retained links after completion. New sections provide Scratchpad, actual expenses with monthly/date-range summaries, deployment tracking, and audit/query history. Desktop settings support a duress password and offline password recovery using a previously generated recovery code. See [implementation details, tests, migration and limitations](IMPLEMENTATION.md). Email-based reset is not available in this local-only app.

The new desktop package is `release/daftar-v1.2/Daftar-win32-x64/Daftar.exe`. Back up your vault before switching versions. Portable backup restores require the backup's password and clear duress/recovery configuration.

**Windows desktop version:** open `Desktop.bat`. The desktop app saves encrypted data in your user folder under `DaftarData`, independently of browser storage. See [DESKTOP.md](DESKTOP.md) for the executable, data location, and moving existing browser data with Backup → Restore. The browser instructions below still apply to `Start.bat`.

## English / العربية and your existing files

Use **English / العربية** on the welcome screen or in the app header. The selected language is remembered, including layout direction and number/date formatting. Switching languages leaves your saved content and unsaved form values unchanged.

Run **Start.bat**, then open **http://localhost:8765** and create or unlock your vault. The seven original workspace `.txt` files are automatically imported and encrypted with your notebook password. No password needs to be shared with anyone. Accounts (`accounts`, `credentials`, `keys`), queries (`query`), meetings (`meetings`), and notes (`orders` and `notes`) retain their complete original text in the content field. Imported contents are hidden on the overview cards; use **View / edit** to read them.

The original files stay in the parent folder and are never modified. Their contents are not bundled into JavaScript or HTML. A small local Python server reads only the seven named files, and the browser imports them after unlocking. The import endpoint uses a per-run token, same-origin checks, and no caching. It is not a remote backend or cloud sync.

Repeated visits do not duplicate the files or overwrite your edits. Deleting an imported item does not reimport it automatically. To deliberately import a file again, use the manual file picker in **Manage data**. Changed original files are not automatically synchronized.

Opening `index.html` directly still works for the notebook, but browser file permissions prevent automatic access to the parent folder. Use **Start.bat** for automatic import, or select the files manually. If an older server is running, close its terminal and restart **Start.bat**. Keep using the same browser and address to access the same saved vault.

زر **English / العربية** يغيّر اللغة واتجاه الواجهة ويحفظ اختيارك. شغّل **Start.bat** وافتح الدفتر بكلمة مرورك؛ الملفات السبعة تُستورد تلقائيًا بنصها الكامل وتتحفظ مشفرة، بدون تكرار أو تعديل الملفات الأصلية. افتح **عرض / تعديل** لقراءة المحتوى المستورد.

تطبيق عربي محلي لحفظ الروابط والحسابات حسب البيئة والاجتماعات والسوشيال ميديا والملاحظات وSQL والمهام والمصروفات.

## التشغيل

افتح `Start.bat` لتشغيل التطبيق باستخدام Python، ثم افتح http://localhost:8765 . اترك نافذة التشغيل مفتوحة أثناء الاستخدام. أو افتح `index.html` مباشرة في متصفح حديث يدعم Web Crypto؛ يفضل استخدام طريقة التشغيل الثابتة الأولى دائمًا.

أنشئ كلمة مرور من 8 أحرف على الأقل. استخدم نفس المتصفح والعنوان في كل مرة لأن التخزين مرتبط بهما. البيانات تبقى بعد إغلاق المتصفح أو الجهاز. لا تستخدم التصفح الخاص للحفظ الدائم. لا توجد خدمة سحابية أو مزامنة تلقائية.

## الاستخدام

- أضف عناصر وحدد القسم والبيئة، وابحث فيها أو ثبتها في المفضلة.
- من الدائرة أعلى الصفحة افتح إدارة البيانات لاستيراد ملفات Notepad كملاحظات ثم تعديل أقسامها. لا يتم تعديل ملفاتك الأصلية أو إرسالها إلى أي جهة.
- أضف مصروفًا مرة واحدة أو متكررًا شهريًا أو سنويًا. اختر شهرًا، ثم عرض الشهر أو السنة كاملة. سجل دفع كل قسط بصورة مستقلة. المبالغ تُجمع لكل عملة على حدة بدون تحويل عملات.
- الأقساط تبدأ من تاريخ الاستحقاق، وتاريخ يوم 31 يتكيف مع آخر يوم في الشهر القصير. بعد تسجيل دفعات لا يمكن تغيير مبلغ المصروف أو عملته أو جدوله حفاظًا على السجل؛ يمكن إضافة مصروف جديد. حذف المصروف يحذف جميع أقساطه بعد التأكيد.
- صدّر نسخة احتياطية بانتظام. الاستعادة تتحقق من كلمة مرور النسخة قبل استبدال البيانات. فقدان كلمة المرور لا يمكن علاجه، ومسح بيانات المتصفح يحذف النسخة المحلية.

## التطوير وربط backend

لا توجد مكتبات أو build أو اتصالات خارجية. `index.html` للواجهة، `style.css` للتصميم و`app.js` للمنطق، و`i18n.js` للترجمة. `server.py` يشغّل الواجهة ويقرأ الملفات المحلية للاستيراد فقط. الدفتر يُشفّر باستخدام AES-GCM 256 بمفتاح مشتق من كلمة المرور عبر PBKDF2-SHA256 (310000 دورة وsalt عشوائي). يُحفظ الغلاف المشفر فقط في localStorage. البيانات المفكوكة تبقى في ذاكرة الصفحة أثناء فتح الدفتر، لذلك استخدم زر القفل على الأجهزة المشتركة.

نموذج البيانات: `entries` للعناصر اليومية و`expenses` لتعريفات المصروفات. `paid` خريطة تاريخ القسط إلى وقت تسجيل الدفع. الدالة `occurrences` تولد أقساط الفترة، و`commit` و`save` مسؤولتان عن تعديل البيانات وحفظها. يمكن استبدال طبقة الحفظ بطلبات API لاحقًا مع إضافة المصادقة والتحقق على الخادم. هذا تطبيق محلي أولي ولم يخضع لتدقيق أمني مستقل كمدير كلمات مرور متخصص.

للتحقق: `node --check app.js` ثم `node test.cjs`.

Browser integration checks: `node browser-test.cjs` (requires local Chrome and Python). Uses a disposable browser profile, verifies all seven file contents without logging them, and checks language switching, import deduplication, encryption persistence, and endpoint access control.
