# 2nd Egyptian Board of Radiology / FRCR2A MCQ

مشروع ثابت للنشر عبر GitHub Pages. لا يحتاج إلى خادم أو قاعدة بيانات؛ ملفات الأسئلة والاختبارات تعمل داخل المتصفح.

## محتويات الحزمة

- `site/index.html`: صفحة الموقع.
- `site/files/`: ملفات PDF التي ترتبط بها الصفحة فقط.
- `scripts/inject-csp.mjs`: يعيد توليد ترويسة `Content-Security-Policy` داخل `site/index.html`.
- `scripts/validate.mjs`: يتحقق من سلامة بيانات الأسئلة وروابط ملفات PDF وتطابق بصمات CSP.
- `.github/workflows/pages.yml`: يتحقق من الموقع ثم ينشر مجلد `site` تلقائيًا إلى GitHub Pages عند كل تحديث على فرع `main`. جميع الإجراءات مثبتة على commit SHA كامل.

## الصيانة والتحقق

- بعد أي تعديل على `site/index.html` (خاصة السكربتات أو الأنماط أو بيانات الأسئلة) شغّل: `node scripts/inject-csp.mjs` لتحديث بصمات CSP.
- ثم شغّل: `node scripts/validate.mjs` للتأكد من عدم وجود أخطاء تمنع النشر (أخطاء بنية الأسئلة أو روابط PDF المفقودة أو بصمات CSP القديمة). نفس الأمر يعمل تلقائيًا في GitHub Actions قبل كل نشر.
- التحذيرات غير الحاجزة (مثل سؤال بلا شرح أو نص مكرر) تُعرض فقط ولا توقف النشر.

## النشر

1. أنشئ مستودعًا جديدًا على GitHub باسم `2nd-egyptian-board-radiology-frcr2a-mcq`.
2. ارفع **محتويات** هذا المجلد إلى جذر المستودع، ثم ادفعها إلى فرع `main`. إذا كان الفرع الافتراضي باسم مختلف، عدّل اسم الفرع في `pages.yml`.
3. من `Settings → Pages` اختر `GitHub Actions` كمصدر النشر.
4. بعد نجاح التشغيل الأول، سيظهر رابط الموقع في إعدادات Pages.

صفحة GitHub الرسمية: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site

ملاحظة: GitHub Pages متاح للمستودعات العامة على الخطة المجانية، أما المستودعات الخاصة فتحتاج خطة مؤهلة. قبل النشر العام، تأكد من أن لديك حق إتاحة محتوى الأسئلة وملفات PDF للآخرين.
