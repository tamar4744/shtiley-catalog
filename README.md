# קטלוג שתילי אריה: קובץ PDF יומי בכתובת קבועה

פעם ביום GitHub פותח את לשונית "קטלוג" של מערכת קליטת המוצרים בדפדפן אוטומטי,
ממלא אותה במוצרים שמפורסמים באתר באותו רגע, ושומר PDF.

| מה | איפה |
|---|---|
| הקטלוג | `https://tamar4744.github.io/shtiley-catalog/shtiley-catalog.pdf` |
| קובץ מצב | `https://tamar4744.github.io/shtiley-catalog/catalog.json` |
| מסמך החיבור למתחברים | `https://tamar4744.github.io/shtiley-catalog/` |

- **עדכון ידני:** בלשונית Actions → daily catalogue → Run workflow.
- **עצירה:** Actions → daily catalogue → ⋯ → Disable workflow.
- **בנייה במחשב:** `npm install` ואז `APP_HTML=../shtiley-local/index.html node generate.mjs` (התוצאה ב-`public/`).
- **שינוי עיצוב:** משנים את הקטלוג במערכת ומפרסמים כרגיל. הבנייה הבאה לוקחת את העיצוב החדש.

אין כאן סיסמאות או מפתחות: כל מה שנקרא ציבורי באתר, ושרת המערכת לא מקבל אף בקשה.
