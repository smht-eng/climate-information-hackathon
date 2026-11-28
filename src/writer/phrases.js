// Fixed bilingual wording for hazard labels and practical actions.
// The Burmese here was drafted by an AI and MUST be reviewed by a native
// speaker before launch. Edit freely; keep actions free of numbers (the
// number check only allows numbers that appear in the day's facts).

export const LABELS = {
  heat_caution: { en: "Heat caution", my: "အပူချိန် သတိပြုရန်" },
  heat_danger: { en: "Heat danger", my: "အပူလွန်ကဲ အန္တရာယ်" },
  heatwave: { en: "Heat wave", my: "အပူလှိုင်း" },
  rain_heavy: { en: "Heavy rain", my: "မိုးသည်းထန်" },
  rain_very_heavy: { en: "Very heavy rain", my: "မိုးအလွန်သည်းထန်" },
  flood_watch: { en: "Flood watch", my: "ရေကြီးနိုင်ခြေ စောင့်ကြည့်ရန်" },
  flood_warning: { en: "Flood warning", my: "ရေကြီး သတိပေးချက်" },
  flood_severe: { en: "Severe flood warning", my: "ပြင်းထန်သော ရေကြီး သတိပေးချက်" },
  smoke_unhealthy: { en: "Unhealthy air", my: "ကျန်းမာရေးနှင့် မညီညွတ်သော လေထု" },
  smoke_very_unhealthy: { en: "Very unhealthy air", my: "ကျန်းမာရေးနှင့် အလွန်မညီညွတ်သော လေထု" },
  earthquake: { en: "Earthquake", my: "ငလျင်" },
  earthquake_strong: { en: "Strong earthquake", my: "ပြင်းထန်သော ငလျင်" },
  earthquake_major: { en: "Major earthquake", my: "အလွန်ပြင်းထန်သော ငလျင်" },
  gdacs_green: { en: "Disaster alert (green)", my: "ဘေးအန္တရာယ် သတိပေးချက် (အစိမ်း)" },
  gdacs_orange: { en: "Disaster alert (orange)", my: "ဘေးအန္တရာယ် သတိပေးချက် (လိမ္မော်)" },
  gdacs_red: { en: "Disaster alert (red)", my: "ဘေးအန္တရာယ် သတိပေးချက် (အနီ)" },
};

export const ACTIONS = {
  heat: {
    en: "Drink water often, rest in the shade and avoid hard work in the middle of the day.",
    my: "ရေ မကြာခဏ သောက်ပါ၊ အရိပ်တွင် နားပါ၊ နေ့လယ်ခင်း အလုပ်ကြမ်း ရှောင်ပါ။",
  },
  rain: {
    en: "Clear drains, stay away from streams and steep slopes, and keep phones charged.",
    my: "ရေမြောင်းများ ရှင်းပါ၊ ချောင်းနှင့် တောင်စောင်းများမှ ဝေးဝေးနေပါ၊ ဖုန်းအားသွင်းထားပါ။",
  },
  flood: {
    en: "Move seed stock, documents and animals to higher ground and agree where to go if water rises.",
    my: "မျိုးစေ့၊ စာရွက်စာတမ်းနှင့် တိရစ္ဆာန်များကို မြင့်သောနေရာသို့ ရွှေ့ပါ၊ ရေတက်လာလျှင် သွားမည့်နေရာ ကြိုတင် သဘောတူထားပါ။",
  },
  smoke: {
    en: "Keep children and older people indoors and wear a mask outside if you can.",
    my: "ကလေးနှင့် သက်ကြီးရွယ်အိုများကို အိမ်တွင်း၌ ထားပါ၊ အပြင်ထွက်လျှင် နှာခေါင်းစည်း တပ်ပါ။",
  },
  earthquake: {
    en: "Check buildings for cracks before going back inside and expect aftershocks.",
    my: "အဆောက်အအုံ အက်ကွဲမှု စစ်ဆေးပြီးမှ ပြန်ဝင်ပါ၊ နောက်ဆက်တွဲ ငလျင်များ ရှိနိုင်ပါသည်။",
  },
  gdacs: {
    en: "Follow updates from local leaders and relief groups.",
    my: "ဒေသခံ ခေါင်းဆောင်များနှင့် ကယ်ဆယ်ရေးအဖွဲ့များ၏ သတင်းကို စောင့်ကြည့်ပါ။",
  },
};

export const WORDS = {
  possible: { en: "Possible", my: "ဖြစ်နိုင်ခြေ" },
  today: { en: "today", my: "ယနေ့" },
  tomorrow: { en: "tomorrow", my: "မနက်ဖြန်" },
  calm: {
    en: "No warnings today for northern and eastern Myanmar.",
    my: "ယနေ့ မြန်မာ မြောက်ပိုင်းနှင့် အရှေ့ပိုင်းအတွက် သတိပေးချက် မရှိပါ။",
  },
  more: { en: "more", my: "နောက်ထပ်" },
};
