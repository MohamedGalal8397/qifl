'use strict';
const translations = {
  "⚙ الإعدادات": "⚙ Settings",
  "الإعدادات": "Settings",
  "كلمة مرور ضعيفة": "Weak password",
  "كلمة مرور مقبولة": "Fair password",
  "كلمة مرور قوية": "Strong password",
  "نسخ": "Copy",
  "إظهار": "Show",
  "إخفاء": "Hide",
  "توليد": "Generate",
  "نسخ كلمة المرور": "Copy password",
  "تم نقل دفترك. أعد ضبط كلمة مرور الطوارئ من الإعدادات.": "Your notebook moved over. Set your duress password again in settings.",
  "لسه ماعملتش رمز استرداد. أنشئه من إدارة البيانات.": "You have no recovery code yet. Create one in Manage data.",
  "تأكيد كلمة المرور": "Confirm password",
  "أنشئ دفترك ←": "Create your notebook →",
  "استورد دفترك ←": "Import your notebook →",
  "لقينا دفترك من النسخة القديمة. أدخل كلمة مروره لنقله، والملف القديم هيفضل زي ما هو.": "We found your notebook from the old version. Enter its password to bring it over; the old file stays as it is.",
  "كلمتا المرور غير متطابقتين.": "The passwords do not match.",
  "تم نقل دفترك. أعد إنشاء رمز الاسترداد وكلمة مرور الطوارئ من الإعدادات.": "Your notebook moved over. Create a new recovery code and duress password in settings.",
  "تم نقل دفترك بأمان.": "Your notebook moved over safely.",
  "ملف الدفتر كان تالفًا، فاتفتح من آخر نسخة سليمة.": "The notebook file was damaged, so it opened from the last good copy.",
  "تعذر حفظ المسودة، فالمسودة فضلت مفتوحة.": "The draft could not be saved, so it stayed open.",
  "بياناتك مشفرة ومحفوظة على هذا الجهاز فقط. احتفظ بكلمة المرور ورمز الاسترداد.": "Your data is encrypted and stays on this device only. Keep your password and recovery code safe.",
  "إنشاء دفتر جديد بدل الاستيراد": "Start a new notebook instead",
  "نسيت كلمة المرور؟": "Forgot password?",
  "الحفظ تلقائي في ملف مشفر على جهازك. استخدم نسخة احتياطية لنقل بياناتك لجهاز تاني.": "Changes save automatically to an encrypted file on your device. Use a backup to move to another device.",
  "نسخة احتياطية": "Backup",
  "نسخة احتياطية مشفرة": "Encrypted backup",
  "كلمة مرور الدفتر": "Notebook password",
  "كلمة مرور النسخة": "Backup password",
  "كلمة مرور الدفتر الحالي": "Current notebook password",
  "تم حفظ النسخة المشفرة": "Encrypted backup saved",
  "استبدال الدفتر الحالي بهذه النسخة؟ هتتحفظ نسخة من الدفتر الحالي في مجلد البيانات.": "Replace the current notebook with this backup? A copy of the current notebook is kept in the data folder.",
  'نوع الملاحظة': 'Note type',
  'كل الأنواع': 'All types',
  استعلام: 'Query',
  مهمة: 'Task',
  'موقع حفظ البيانات': 'Data file location',
  'فتح مجلد البيانات': 'Open data folder',
  متابعة: 'Continue',
  'لنقل بيانات المتصفح: صدّر نسخة احتياطية منه ثم استعدها هنا بنفس كلمة المرور.':
    'To move browser data: export a backup there, then restore it here with the same password.',
  'بياناتك مشفرة في مجلد DaftarData على جهازك. احتفظ بكلمة المرور ونسخة احتياطية.':
    'Your data is encrypted in the DaftarData folder on your computer. Keep your password and a backup safe.',
  'الحفظ تلقائي في ملف مشفر على جهازك. استخدم نسخة احتياطية لنقل بياناتك.':
    'Changes are saved automatically to an encrypted file on your computer. Use a backup to transfer your data.',
  'تعذر قراءة البيانات المحفوظة. تحقق من صلاحيات مجلد البيانات أو استعد نسخة احتياطية.':
    'Could not read saved data. Check data-folder permissions or restore a backup.',
  'اختر ملفاتك من زر استيراد ملفات Notepad، أو استعد نسخة احتياطية.':
    'Choose your files with Import Notepad files, or restore a backup.',

  'دفتر — مساحتك اليومية': 'Daftar — Your daily workspace',
  د: 'D',
  دفتر: 'Daftar',
  'أهلًا بك في دفتر': 'Welcome to Daftar',
  'مكان واحد لكل التفاصيل اللي محتاج تفتكرها.': 'One place for everything you need to remember.',
  'كلمة مرور الدفتر': 'Daftar password',
  '٨ أحرف على الأقل': 'At least 8 characters',
  'افتح مساحتك ←': 'Open your workspace →',
  'بياناتك محفوظة ومشفرة في هذا المتصفح. احتفظ بكلمة المرور والنسخ الاحتياطية؛ لا يمكن استعادة كلمة مرور مفقودة.':
    'Your data is encrypted in this browser. Keep your password and backups safe; a lost password cannot be recovered.',
  'استعادة نسخة احتياطية': 'Restore a backup',
  'كل تفاصيل يومك،': 'Every detail of your day,',
  'في مكانها': 'in the right',
  'الصح.': 'place.',
  'أفكارك · حساباتك · التزاماتك': 'Ideas · Accounts · Commitments',
  'مساحتك الشخصية': 'YOUR WORKSPACE',
  'محفوظ على جهازك': 'Saved on your device',
  'تفاصيل صغيرة. يوم أكثر ترتيبًا.': 'Small details. A more organized day.',
  'قفل الدفتر ↗': 'Lock Daftar ↗',
  مساحتي: 'My workspace',
  '↓ نسخة احتياطية': '↓ Backup',
  'إدارة البيانات': 'Manage data',
  'نظرة عامة': 'Overview',
  المفضلة: 'Favorites',
  الروابط: 'Links',
  'الحسابات وكلمات المرور': 'Accounts & passwords',
  الاجتماعات: 'Meetings',
  'السوشيال ميديا': 'Social media',
  الملاحظات: 'Notes',
  الاستعلامات: 'Queries',
  المهام: 'Tasks',
  المصروفات: 'Expenses',
  'كل حاجة في مكانها': 'Everything in its place',
  'مساحة هادئة لترتيب تفاصيل يومك ومتابعة التزاماتك.':
    'A calm space to organize your day and keep track of commitments.',
  '＋ إضافة جديدة': '＋ Add new',
  'دفترك اليومي': 'Your daily notebook',
  'أفكار أقل في بالك.': 'Less on your mind.',
  'مساحة أكبر ليومك.': 'More room for your day.',
  'احفظ التفاصيل هنا، وارجع لها وقت ما تحتاج.':
    'Keep the details here, and find them whenever you need them.',
  '＋ اكتب ملاحظة': '＋ Write a note',
  'خطوة بخطوة': 'One step at a time',
  'يومك مترتب ✓': 'Your day, organized ✓',
  'آخر الإضافات': 'Recent additions',
  'ابحث عن عنوان، ملاحظة أو بيئة…': 'Search a title, note, or environment…',
  بحث: 'Search',
  البيئة: 'Environment',
  'كل البيئات': 'All environments',
  'فترة المصروفات': 'Expense period',
  الشهر: 'Month',
  السنة: 'Year',
  'حالة الدفع': 'Payment status',
  'كل الحالات': 'All statuses',
  'مطلوب دفعها': 'Unpaid',
  مدفوعة: 'Paid',
  'كل تغييراتك محفوظة محليًا': 'All changes saved locally',
  'دفتر • مساحتك الخاصة': 'Daftar • Your private workspace',
  'إضافة جديدة': 'Add new',
  القسم: 'Section',
  العنوان: 'Title',
  'سمّي الحاجة عشان تلاقيها بسهولة': 'Give it a name so it is easy to find',
  الرابط: 'Link',
  'اسم المستخدم / البريد': 'Username / email',
  'كلمة المرور': 'Password',
  'التاريخ والوقت': 'Date and time',
  'المحتوى / ملاحظات': 'Content / notes',
  'اكتب التفاصيل هنا…': 'Write the details here…',
  'تثبيت في المفضلة': 'Add to favorites',
  حفظ: 'Save',
  إلغاء: 'Cancel',
  'تفاصيل المصروف': 'Expense details',
  'اسم المصروف': 'Expense name',
  'إيجار، اشتراك، فاتورة…': 'Rent, subscription, bill…',
  المبلغ: 'Amount',
  العملة: 'Currency',
  'تاريخ الاستحقاق': 'Due date',
  التكرار: 'Repeat',
  'مرة واحدة': 'One time',
  'كل شهر': 'Every month',
  'كل سنة': 'Every year',
  التصنيف: 'Category',
  'منزل وفواتير': 'Home & bills',
  اشتراكات: 'Subscriptions',
  'طعام ومشتريات': 'Food & shopping',
  مواصلات: 'Transport',
  صحة: 'Health',
  تعليم: 'Education',
  أخرى: 'Other',
  ملاحظات: 'Notes',
  'التكرار يبدأ من تاريخ الاستحقاق. يمكنك تسجيل دفع كل قسط بشكل مستقل.':
    'Recurrence starts on the due date. Record each installment’s payment separately.',
  'حفظ المصروف': 'Save expense',
  'بياناتك تحت إيدك': 'Your data, in your hands',
  'الحفظ تلقائي في هذا المتصفح. خُد نسخة احتياطية قبل نقل الجهاز أو مسح بيانات المتصفح.':
    'Changes are saved automatically in this browser. Make a backup before changing devices or clearing browser data.',
  '↑ استيراد ملفات Notepad': '↑ Import Notepad files',
  'كل ملف يُضاف كملاحظة خاصة، ويمكن تعديل قسمه بعد الاستيراد. الملفات الأصلية تبقى كما هي.':
    'Each file is imported with its complete contents and an appropriate section. You can edit it afterward. Original files stay unchanged.',
  '↑ استعادة نسخة دفتر المشفرة': '↑ Restore encrypted Daftar backup',
  'الاستعادة تستبدل بيانات الدفتر الحالية بعد تأكيدك. تحتاج كلمة مرور النسخة المستوردة.':
    'Restoring replaces the current notebook after confirmation. You need the imported backup’s password.',
  'جارٍ الحفظ…': 'Saving…',
  '✓ كل تغييراتك محفوظة ومشفرة محليًا': '✓ All changes saved and encrypted locally',
  'تعذر الحفظ — صدّر نسخة احتياطية الآن': 'Could not save — export a backup now',
  'تعذر الحفظ. احتفظ بنسخة احتياطية قبل الإغلاق.': 'Could not save. Export a backup before closing.',
  'دفترك في انتظارك. أدخل كلمة المرور للمتابعة.':
    'Your notebook is waiting. Enter your password to continue.',
  'أنشئ كلمة مرور لدفترك الجديد، وابدأ ترتيب يومك.':
    'Create a password for your new notebook and start organizing your day.',
  'افتح التطبيق عبر localhost باستخدام ملف التشغيل.': 'Open the app on localhost using Start.bat.',
  'تعذر فتح الدفتر. تأكد من كلمة المرور وإتاحة التخزين في المتصفح.':
    'Could not unlock Daftar. Check your password and browser storage permissions.',
  'تابع اللي دفعته واللي عليك، شهر بشهر وعلى مدار السنة.':
    'Track what you have paid and what is due, month by month and across the year.',
  '＋ إضافة مصروف': '＋ Add expense',
  'التزامات الفترة': 'Commitments this period',
  المحفوظات: 'Saved items',
  'إجمالي المستحق': 'Total due',
  'المبالغ منفصلة حسب العملة': 'Amounts grouped by currency',
  'تم دفعه': 'Paid',
  'أقساط مسجلة كمدفوعة': 'Installments marked as paid',
  'متبقي للدفع': 'Remaining',
  'التزامات الفترة المختارة': 'Commitments for the selected period',
  متأخر: 'Overdue',
  'تجاوز تاريخ الاستحقاق': 'Past the due date',
  'كل المحفوظات': 'All saved items',
  'كل تفاصيلك في مكان واحد': 'All your details in one place',
  'مهام متبقية': 'Open tasks',
  'خطوة صغيرة كل يوم': 'One small step each day',
  'مصروفات الشهر': 'Monthly expenses',
  'متبقي للدفع هذا الشهر': 'Still due this month',
  'حاجاتك المهمة قريبة منك': 'Your important things, close by',
  'مساحة لتفاصيلك الجديدة': 'Room for your next detail',
  'أضف أول عنصر من الزر بالأعلى، أو عدّل البحث والفلاتر.':
    'Add your first item above, or adjust your search and filters.',
  'بيانات حساب محفوظة ومشفرة': 'Account details saved and encrypted',
  'بدون تفاصيل إضافية': 'No additional details',
  'فتح ↗': 'Open ↗',
  'إعادة فتح': 'Reopen',
  '✓ تم': '✓ Done',
  'عرض / تعديل': 'View / edit',
  حذف: 'Delete',
  '✓ مدفوع': '✓ Paid',
  مطلوب: 'Due',
  شهري: 'Monthly',
  سنوي: 'Yearly',
  'إلغاء الدفع': 'Undo payment',
  '✓ تسجيل الدفع': '✓ Mark paid',
  تعديل: 'Edit',
  'عرض وتعديل': 'View and edit',
  'للحفاظ على سجل الدفع، أضف مصروفًا جديدًا لتغيير المبلغ أو الجدول.':
    'To preserve payment history, add a new expense to change the amount or schedule.',
  'حذف هذا العنصر نهائيًا؟': 'Permanently delete this item?',
  'حذف المصروف وكل أقساطه وسجل دفعه؟': 'Delete this expense, all installments, and its payment history?',
  'تم تجهيز النسخة المشفرة للتنزيل': 'Encrypted backup ready to download',
  'تعذر تصدير النسخة': 'Could not export the backup',
  'أدخل كلمة مرور النسخة الاحتياطية للتحقق منها:': 'Enter the backup password to verify it:',
  'تم التحقق من النسخة. استبدال الدفتر الحالي بها؟ تأكد من حفظ نسخة من بياناتك الحالية.':
    'Backup verified. Replace your current notebook? Make sure you have a backup of your current data.',
  'تعذر الاستعادة: تحقق من الملف وكلمة المرور ومساحة التخزين.':
    'Could not restore: check the file, password, and available storage.',
  'تعذر الاستيراد. الحد الأقصى للملف ٢ ميجابايت.': 'Could not import. Maximum file size is 2 MB.',
  'انتظر اكتمال الحفظ': 'Please wait for saving to finish',
  'استيراد ملفات المجلد': 'Import workspace files',
  'افتح التطبيق من Start.bat لاستيراد ملفات المجلد تلقائيًا، أو اختر الملفات يدويًا أدناه.':
    'Open the app with Start.bat to import workspace files automatically, or select them manually below.',
  'تم استيراد ملفات المجلد وحفظها مشفرة.': 'Workspace files imported and saved encrypted.',
  'ملفات المجلد موجودة بالفعل في الدفتر.': 'Workspace files are already in your notebook.',
  'تعذر استيراد ملفات المجلد. يمكنك المحاولة من إدارة البيانات.':
    'Could not import workspace files. Retry from Manage data.',
  'محتوى خاص — افتح العنصر لعرضه': 'Private content — open this item to view',
  'ملفات مستوردة': 'Imported files',
  قسط: 'installments',
  عنصر: 'items'
};
const featureTranslations = {
  "Your data": "بياناتك",
  "Page privacy": "خصوصية الصفحة",
  "Mode": "الوضع",
  "New pages": "الصفحات الجديدة",
  "Off": "إيقاف",
  "Selective blur": "إخفاء أجزاء",
  "Reverse reveal": "إظهار جزء فقط",
  "Select region": "تحديد منطقة",
  "Temporarily reveal": "إظهار مؤقت",
  "Hide again": "إخفاء تاني",
  "Reset": "مسح التحديد",
  "Exit": "خروج",
  "Hides parts of this screen only. It does not encrypt anything.": "بيخفي أجزاء من الشاشة دي بس، ومش بيشفر حاجة.",
  "Privacy temporarily paused": "الخصوصية متوقفة مؤقتًا",
  "Reverse reveal active": "إظهار جزء فقط مفعل",
  "Selective blur active": "إخفاء الأجزاء مفعل",
  "Privacy off": "الخصوصية مقفولة",
  "Drag a region on the page. Press Escape to cancel selection.": "اسحب على المنطقة في الصفحة. اضغط Esc للإلغاء.",
  "Default saved for new app pages.": "اتحفظ للصفحات الجديدة.",
  "Lock automatically after": "القفل التلقائي بعد",
  "1 minute": "دقيقة واحدة",
  "5 minutes": "٥ دقايق",
  "15 minutes": "١٥ دقيقة",
  "30 minutes": "٣٠ دقيقة",
  "Never": "أبدًا",
  "Copy": "نسخ",
  "I saved this code": "حفظت الرمز ده",
  "Continue": "متابعة",
  "Wrong password. Check it and try again.": "كلمة المرور غير صحيحة. راجعها وحاول تاني.",
  "Too many attempts. Wait a little and try again.": "محاولات كتير. استنى شوية وحاول تاني.",
  "The notebook is locked.": "الدفتر مقفول.",
  "A notebook already exists on this device.": "فيه دفتر موجود بالفعل على الجهاز ده.",
  "No notebook was found on this device.": "مفيش دفتر على الجهاز ده.",
  "This file is damaged or is not a Daftar file.": "الملف ده تالف أو مش ملف دفتر.",
  "The notebook is too large to save.": "الدفتر كبير جدًا ومش هينحفظ.",
  "Use a different password of at least 8 characters.": "استخدم كلمة مرور مختلفة من ٨ أحرف على الأقل.",
  "Confirm your password again to continue.": "أكد كلمة المرور تاني عشان تكمل.",
  "The notebook changed. Close this form and try again.": "الدفتر اتغير. اقفل النموذج ده وحاول تاني.",
  "This item changed in another window. Your draft is still here: copy it, then refresh.": "العنصر ده اتغير في نافذة تانية. المسودة لسه موجودة: انسخها وبعدين حدّث.",
  "This action is not available.": "الإجراء ده مش متاح.",
  "That code is not valid.": "الرمز ده غير صحيح.",
  "Could not write to the data folder. Check disk space and permissions.": "تعذر الحفظ في مجلد البيانات. راجع المساحة والصلاحيات.",
  "Change password": "تغيير كلمة المرور",
  "Recovery code": "رمز الاسترداد",
  "Duress password": "كلمة مرور الطوارئ",
  "Current password": "كلمة المرور الحالية",
  "New password": "كلمة المرور الجديدة",
  "Confirm new password": "تأكيد كلمة المرور الجديدة",
  "All your data stays exactly as it is. Old backups keep their old password.": "كل بياناتك هتفضل زي ما هي. النسخ الاحتياطية القديمة بتفضل بكلمة مرورها القديمة.",
  "Passwords do not match": "كلمتا المرور غير متطابقتين",
  "Save your recovery code": "احفظ رمز الاسترداد",
  "This is the only way back in if you forget your password. It is shown once. Keep it somewhere safe, outside this app.": "ده الطريق الوحيد لدفترك لو نسيت كلمة المرور. بيظهر مرة واحدة، فاحفظه في مكان آمن خارج التطبيق.",
  "I've saved it": "حفظته",
  "A new code replaces any earlier one.": "الرمز الجديد بيلغي أي رمز قبله.",
  "New duress password": "كلمة مرور طوارئ جديدة",
  "Turn off the duress password": "إيقاف كلمة مرور الطوارئ",
  "A duress password opens a separate empty notebook. Setting a new one clears the previous empty notebook.": "كلمة مرور الطوارئ بتفتح دفتر فاضي منفصل. تعيين واحدة جديدة بيمسح الدفتر الفاضي السابق.",
  "Enter a duress password": "أدخل كلمة مرور الطوارئ",
  "Recover notebook": "استرداد الدفتر",
  "Your data stays as it is. You will get a new recovery code, because each one works only once.": "بياناتك هتفضل زي ما هي. هتاخد رمز استرداد جديد، لأن كل رمز بيشتغل مرة واحدة.",
  "Recovery works only if you create a recovery code before losing your password. Keep it outside this notebook.": "الاسترداد بيشتغل بس لو أنشأت الرمز قبل ما تنسى كلمة المرور. احفظه خارج الدفتر.",
  "Access lasts five minutes. Only this credential will be revealed.": "الوصول بيستمر خمس دقايق، وللحساب ده بس.",
  "Production access ends in 30 seconds. Save your changes now.": "الوصول لـ Production هينتهي بعد ٣٠ ثانية. احفظ تعديلاتك دلوقتي.",
  "Production access ended. Your other edits are kept; re-authenticate to save them.": "الوصول لـ Production انتهى. تعديلاتك موجودة، بس أكد كلمة المرور عشان تحفظها.",
  "Security": "الأمان",
  Scratchpad: 'مسودة سريعة',
  'Actual expenses': 'المصروفات الفعلية',
  Deployments: 'عمليات النشر',
  'Audit log': 'سجل النشاط',
  Frequency: 'التكرار',
  'One time': 'مرة واحدة',
  Daily: 'يومي',
  'Meeting time': 'وقت الاجتماع',
  'Meeting status': 'حالة الاجتماع',
  'Note folder': 'مجلد الملاحظة',
  'No environment': 'بدون بيئة',
  'No folder': 'بدون مجلد',
  History: 'السجل',
  PROCESSING: 'جارٍ',
  COMPLETED: 'مكتمل',
  CANCELLED: 'ملغي',
  Search: 'بحث',
  Folder: 'مجلد',
  'All folders': 'كل المجلدات',
  'New folder': 'مجلد جديد',
  'Rename folder': 'إعادة تسمية المجلد',
  'Delete folder': 'حذف المجلد',
  'Clear selected': 'مسح المحدد',
  'Clear all temporary entries': 'مسح كل المسودات',
  'New permanent note folder': 'مجلد ملاحظات جديد',
  Select: 'تحديد',
  Open: 'فتح',
  'Convert to note': 'تحويل إلى ملاحظة',
  Clear: 'مسح',
  Close: 'إغلاق',
  'Quick notes': 'ملاحظات سريعة',
  Saved: 'تم الحفظ',
  'Saving…': 'جارٍ الحفظ…',
  'Retry save': 'إعادة محاولة الحفظ',
  'Write or paste anything…': 'اكتب أو الصق أي شيء…',
  Month: 'الشهر',
  From: 'من',
  To: 'إلى',
  Category: 'التصنيف',
  'All categories': 'كل التصنيفات',
  'Actual spending': 'المصروف الفعلي',
  'Required payments': 'الالتزامات المستحقة',
  'Paid obligations': 'التزامات مدفوعة',
  'Pending / overdue': 'مطلوب / متأخر',
  'Spending by category': 'الإنفاق حسب التصنيف',
  'Obligations in this date range': 'الالتزامات خلال الفترة',
  'Actual expense': 'مصروف فعلي',
  Description: 'الوصف',
  Amount: 'المبلغ',
  Currency: 'العملة',
  'Expense date': 'تاريخ المصروف',
  Notes: 'ملاحظات',
  Environment: 'البيئة',
  'All environments': 'كل البيئات',
  Module: 'الوحدة',
  Branch: 'الفرع',
  'Deployment record': 'سجل النشر',
  'Deployment date': 'تاريخ النشر',
  'Time (optional)': 'الوقت (اختياري)',
  Status: 'الحالة',
  'Version / tag': 'الإصدار / الوسم',
  'Commit hash': 'معرّف التعديل',
  Deployer: 'القائم بالنشر',
  DEPLOYED: 'تم النشر',
  IN_PROGRESS: 'جارٍ التنفيذ',
  FAILED: 'فشل',
  ROLLED_BACK: 'تم التراجع',
  Save: 'حفظ',
  Cancel: 'إلغاء',
  Edit: 'تعديل',
  Delete: 'حذف',
  Previous: 'السابق',
  Next: 'التالي',
  'Folder name': 'اسم المجلد',
  'Convert to permanent note': 'تحويل إلى ملاحظة دائمة',
  Title: 'العنوان',
  'Destination folder': 'المجلد المستهدف',
  'Query history': 'سجل الاستعلام',
  'Restore as new version': 'استعادة كإصدار جديد',
  Security: 'الأمان',
  'Duress password & recovery': 'كلمة مرور الطوارئ والاسترداد',
  'Forgot Password?': 'نسيت كلمة المرور؟',
  'Security settings': 'إعدادات الأمان',
  'Current password': 'كلمة المرور الحالية',
  'New duress password (optional)': 'كلمة مرور طوارئ جديدة (اختياري)',
  'Disable duress password': 'تعطيل كلمة مرور الطوارئ',
  'Generate / replace recovery code': 'إنشاء / استبدال رمز الاسترداد',
  'Save your recovery code': 'احفظ رمز الاسترداد',
  'Recovery code': 'رمز الاسترداد',
  "I've saved it": 'تم حفظ الرمز',
  'Recover notebook': 'استرداد الدفتر',
  'Choose a new password': 'اختر كلمة مرور جديدة',
  'New password': 'كلمة المرور الجديدة',
  'Confirm password': 'تأكيد كلمة المرور',
  'No matching records.': 'لا توجد سجلات مطابقة.'
};
let language = localStorage.getItem('daftar.language') === 'en' ? 'en' : 'ar';
function tr(text) {
  return language === 'en' ? translations[text] || text : featureTranslations[text] || text;
}
function locale() {
  return language === 'en' ? 'en-US' : 'ar-EG';
}
const sourceText = new WeakMap(),
  sourceAttributes = new WeakMap();
function translateUI(root = document.body) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.parentElement.closest('script,style,textarea,[data-user-content]')) continue;
    const current = node.nodeValue;
    let record = sourceText.get(node);
    if (!record || current !== record.output) record = { original: current };
    const trimmed = record.original.trim();
    let translated = tr(trimmed.replace(/\s+/g, ' '));
    if (language === 'en')
      translated = translated.replace(/^([\d٠-٩٬٫,\.]+) (قسط|عنصر)$/u, (_, n, unit) => `${n} ${tr(unit)}`);
    record.output = record.original.replace(trimmed, translated);
    sourceText.set(node, record);
    if (current !== record.output) node.nodeValue = record.output;
  }
  root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(el => {
    let records = sourceAttributes.get(el) || {};
    for (const attr of ['placeholder', 'title', 'aria-label'])
      if (el.hasAttribute(attr)) {
        const current = el.getAttribute(attr);
        let r = records[attr];
        if (!r || r.output !== current) r = { original: current };
        r.output = tr(r.original);
        records[attr] = r;
        if (current !== r.output) el.setAttribute(attr, r.output);
      }
    sourceAttributes.set(el, records);
  });
}
function applyLanguage() {
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  document.title = tr('دفتر — مساحتك اليومية');
  document.querySelectorAll('.language-toggle').forEach(b => {
    b.textContent = language === 'ar' ? 'English' : 'العربية';
    b.setAttribute('aria-label', language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية');
  });
  translateUI();
  if (document.getElementById('today'))
    document.getElementById('today').textContent = new Intl.DateTimeFormat(locale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }).format(new Date());
}
document.querySelectorAll('option:not([value])').forEach(option => (option.value = option.textContent));
document.querySelectorAll('.language-toggle').forEach(
  button =>
    (button.onclick = () => {
      language = language === 'ar' ? 'en' : 'ar';
      localStorage.setItem('daftar.language', language);
      if (typeof db !== 'undefined' && db) render();
      applyLanguage();
    })
);
const translationObserver = new MutationObserver(() => translateUI());
translationObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
applyLanguage();
