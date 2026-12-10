#!/usr/bin/env python3
"""One-off data fixups for src/data.rs: realistic pack quantities, extra
diet coverage (vegan / keto / fish breakfasts, microwave & multicooker dishes)
and a couple of tag corrections."""
import re
import sys

path = "src/data.rs"
src = open(path, encoding="utf-8").read()

# ---- per-recipe quantity corrections -------------------------------------
eggs = {
    "syrniki": 0.2, "yaichnitsa": 0.3, "blinchiki": 0.3, "omlet_ovosh": 0.4,
    "tvorozh_zapek": 0.3, "kotlety_grechka": 0.1, "kotlety_grib": 0.1,
    "rib_kotlety": 0.1, "kart_pure_kotleta": 0.1, "frikadelki": 0.1,
}

blocks = re.split(r'(?=\n        r!\(")', src)
out = []
for b in blocks:
    m = re.match(r'\n        r!\("([a-z_0-9]+)"', b)
    if m and m.group(1) in eggs:
        q = eggs[m.group(1)]
        b, n = re.subn(r'\("eggs", [0-9.]+, "уп"\)', '("eggs", %s, "уп")' % q, b)
        if n != 1:
            sys.exit("eggs fix failed for " + m.group(1))
    out.append(b)
src = "".join(out)

# garnish greens: a bunch is a lot for one dish
src = src.replace('("greens", 1.0, "пуч")', '("greens", 0.3, "пуч")')
# bread is sold as a loaf, toasts are slices
src = src.replace('("bread", 2.0, "шт")', '("bread", 0.1, "шт")')

# ---- tag corrections -----------------------------------------------------
def add_tags(rid, column, tags):
    """Add tags to the given column (diets|allergens|dislikes|prefs) of a recipe."""
    global src
    m = re.search(r'\n        r!\("%s",.*?\n        r!\(' % re.escape(rid), src, re.S)
    if not m:
        # last recipe in the file
        m = re.search(r'\n        r!\("%s",.*' % re.escape(rid), src, re.S)
    block = m.group(0)
    lines = block.split("\n")
    # the tag line is the one right after the r!( line; it holds four fields:
    # diets, allergens, dislikes, prefs — each is &[..] or the `empty` helper.
    i = next(k for k, l in enumerate(lines) if l.lstrip().startswith("r!(")) + 1
    toks = re.findall(r"&\[[^\]]*\]|empty", lines[i])
    assert len(toks) == 4, (rid, lines[i])
    pos = {"diets": 0, "allergens": 1, "dislikes": 2, "prefs": 3}[column]
    tok = toks[pos]
    if tok == "empty":
        new = "&[" + ", ".join('"%s"' % t for t in tags) + "]"
    else:
        new = tok[:-1] + ", " + ", ".join('"%s"' % t for t in tags) + "]"
    toks[pos] = new
    lines[i] = "            " + ", ".join(toks) + ","
    src = src.replace(block, "\n".join(lines), 1)

add_tags("borshch", "diets", ["vegan"])
add_tags("shchi", "diets", ["vegan", "small_portions"])
add_tags("yaichnitsa", "diets", ["keto"])
add_tags("chechev_sup", "diets", ["small_portions"])
add_tags("ovosh_salat", "diets", ["small_portions"])
add_tags("smetan_dip", "diets", ["small_portions"])

# ---- new recipes ---------------------------------------------------------
NEW = '''
        r!("ovsyanka_voda", "Овсянка на воде с яблоком", "🥣", "breakfast",
            &["home_cooking", "vegetarian", "vegan", "lean", "fiber", "fresh", "quick", "small_portions"], empty, empty, &["quick", "fresh", "fiber"],
            "stove", 3, 10, 230, 6.0, 4.0, 44.0, 2.0, "oatmeal apple",
            &[("oatmeal", 0.12, "кг"), ("apple", 0.2, "кг"), ("sugar", 0.02, "кг"), ("oil", 0.01, "л")],
            &["Залить овсянку водой.", "Варить 10 минут, помешивая.", "Добавить тёртое яблоко и сахар."]),
        r!("tost_humus", "Тост с хумусом и томатами", "🍅", "breakfast",
            &["home_cooking", "vegetarian", "vegan", "mediterranean", "fresh", "quick", "fiber"], &["gluten", "sesame"], empty, &["quick", "fresh"],
            "toaster", 5, 2, 260, 8.0, 10.0, 34.0, 1.0, "hummus toast",
            &[("bread", 0.1, "шт"), ("beans", 150.0, "г"), ("tomato", 0.15, "кг"), ("lemon", 0.2, "шт"), ("oil", 0.02, "л")],
            &["Подсушить хлеб.", "Измельчить фасоль с лимоном и маслом.", "Намазать хумус, выложить томаты."]),
        r!("omlet_syr", "Омлет с сыром", "🍳", "breakfast",
            &["home_cooking", "vegetarian", "high_protein", "keto", "quick"], &["eggs", "milk"], empty, &["quick", "one_pan"],
            "stove", 3, 6, 300, 20.0, 23.0, 2.0, 1.0, "cheese omelette",
            &[("eggs", 0.3, "уп"), ("cheese", 0.06, "кг"), ("milk", 0.05, "л"), ("oil", 0.02, "л"), ("greens", 0.3, "пуч")],
            &["Взбить яйца с молоком.", "Вылить на разогретую сковороду.", "Посыпать сыром, довести до готовности."]),
        r!("yaichnitsa_losos", "Яичница с лососем", "🐟", "breakfast",
            &["home_cooking", "fish_no_meat", "high_protein", "keto", "mediterranean"], &["eggs", "fish"], &["salmon"], &["quick", "fresh"],
            "stove", 3, 6, 330, 24.0, 24.0, 1.0, 1.0, "salmon eggs",
            &[("eggs", 0.3, "уп"), ("salmon", 80.0, "г"), ("oil", 0.02, "л"), ("greens", 0.3, "пуч")],
            &["Нарезать лосось кубиками.", "Обжарить 1 минуту.", "Залить яйцами и готовить до схватывания."]),
        r!("tvorog_med", "Творог с мёдом и яблоком", "🍯", "breakfast",
            &["home_cooking", "vegetarian", "high_protein", "quick", "fresh", "small_portions"], &["milk"], &["honey"], &["quick", "fresh"],
            "stove", 5, 0, 260, 18.0, 9.0, 26.0, 1.0, "curd honey",
            &[("curd", 1.0, "уп"), ("honey", 0.15, "уп"), ("apple", 0.15, "кг")],
            &["Выложить творог в миску.", "Добавить мёд и нарезанное яблоко."]),
        r!("grechka_griby", "Гречка с грибами и луком", "🍄", "lunch",
            &["home_cooking", "vegetarian", "vegan", "lean", "fiber"], empty, &["mushrooms", "onion"], &["classic", "one_pan", "fiber"],
            "stove", 10, 20, 280, 9.0, 7.0, 46.0, 2.0, "buckwheat mushrooms",
            &[("buckwheat", 0.2, "кг"), ("mushroom", 200.0, "г"), ("onion", 0.1, "кг"), ("oil", 0.04, "л"), ("greens", 0.3, "пуч")],
            &["Отварить гречку.", "Обжарить грибы с луком.", "Смешать, посыпать зеленью."]),
        r!("sup_ovosh", "Овощной суп", "🍲", "lunch",
            &["home_cooking", "vegetarian", "vegan", "lean", "mediterranean", "fiber", "fresh", "small_portions"], empty, empty, &["fresh", "fiber", "batch"],
            "stove", 10, 25, 150, 4.0, 4.0, 24.0, 4.0, "vegetable soup",
            &[("potato", 0.3, "кг"), ("carrot", 0.2, "кг"), ("cabbage", 0.3, "кг"), ("tomato", 0.2, "кг"), ("onion", 0.1, "кг"), ("oil", 0.03, "л"), ("greens", 0.3, "пуч")],
            &["Нарезать овощи.", "Пассеровать лук и морковь.", "Варить с капустой и картофелем 25 минут."]),
        r!("salat_kur", "Салат с курицей и овощами", "🥗", "lunch",
            &["home_cooking", "high_protein", "fresh", "mediterranean", "quick", "small_portions"], empty, &["chicken", "tomatoes"], &["quick", "fresh", "fiber"],
            "stove", 10, 15, 280, 28.0, 12.0, 12.0, 2.0, "chicken salad",
            &[("chicken", 0.3, "кг"), ("cucumber", 0.2, "кг"), ("tomato", 0.2, "кг"), ("greens", 0.3, "пуч"), ("oil", 0.02, "л"), ("lemon", 0.2, "шт")],
            &["Отварить и нарезать курицу.", "Смешать с овощами.", "Заправить маслом и лимоном."]),
        r!("multivar_ris", "Рис с курицей в мультиварке", "🍚", "lunch",
            &["home_cooking", "high_protein", "batch", "classic"], empty, &["chicken"], &["batch", "one_pan"],
            "multicooker", 10, 35, 420, 28.0, 10.0, 52.0, 4.0, "multicooker rice",
            &[("chicken", 0.5, "кг"), ("rice", 0.3, "кг"), ("carrot", 0.2, "кг"), ("onion", 0.1, "кг"), ("oil", 0.03, "л")],
            &["Обжарить курицу с овощами в режиме «Жарка».", "Засыпать рис, залить водой.", "Готовить в режиме «Плов» 35 минут."]),
        r!("makar_ovosh", "Макароны с овощами", "🍝", "dinner",
            &["home_cooking", "vegetarian", "vegan", "mediterranean", "fresh", "lean"], &["gluten"], empty, &["quick", "fresh", "one_pan"],
            "stove", 8, 15, 340, 11.0, 8.0, 56.0, 2.0, "pasta vegetables",
            &[("pasta", 0.2, "кг"), ("tomato", 0.2, "кг"), ("pepper", 1.0, "шт"), ("garlic", 0.3, "шт"), ("oil", 0.03, "л"), ("greens", 0.3, "пуч")],
            &["Отварить макароны.", "Обжарить овощи с чесноком.", "Смешать с пастой."]),
        r!("kart_tush", "Тушёный картофель с овощами", "🥔", "dinner",
            &["home_cooking", "vegetarian", "vegan", "lean", "fiber", "batch"], empty, empty, &["batch", "classic", "one_pan"],
            "stove", 10, 30, 240, 5.0, 7.0, 40.0, 4.0, "potato stew",
            &[("potato", 0.6, "кг"), ("carrot", 0.2, "кг"), ("onion", 0.1, "кг"), ("tomato", 0.2, "кг"), ("oil", 0.04, "л"), ("greens", 0.3, "пуч")],
            &["Нарезать картофель и овощи.", "Тушить под крышкой 30 минут.", "Посыпать зеленью."]),
        r!("zapek_kart", "Картофельная запеканка с фаршем", "🥘", "dinner",
            &["home_cooking", "high_protein", "classic", "batch"], &["milk", "eggs"], empty, &["batch", "family_fav", "classic"],
            "oven", 20, 40, 460, 24.0, 22.0, 40.0, 4.0, "potato casserole",
            &[("potato", 0.8, "кг"), ("mince", 0.4, "кг"), ("onion", 0.1, "кг"), ("milk", 0.2, "л"), ("eggs", 0.2, "уп"), ("oil", 0.03, "л")],
            &["Сделать пюре с молоком.", "Обжарить фарш с луком.", "Выложить слоями и запекать 40 минут при 190°C."]),
        r!("mikro_kart", "Картофель в микроволновке с сыром", "🧀", "dinner",
            &["home_cooking", "vegetarian", "quick"], &["milk"], empty, &["quick"],
            "microwave", 5, 12, 300, 10.0, 12.0, 38.0, 1.0, "microwave potato",
            &[("potato", 0.3, "кг"), ("cheese", 0.05, "кг"), ("oil", 0.01, "л"), ("greens", 0.3, "пуч")],
            &["Нарезать картофель кубиками.", "Готовить под крышкой 10 минут.", "Посыпать сыром и зеленью."]),
'''

marker = "\n    ]\n}\n"
idx = src.rfind(marker)
if idx < 0:
    sys.exit("recipes end marker not found")
src = src[:idx] + "\n" + NEW.rstrip("\n") + src[idx:]

open(path, "w", encoding="utf-8").write(src)
print("recipes now:", src.count('        r!("'))
