"""Game words that the general translation model often gets wrong.

A prompt made only of these words is translated here. Everything else goes to the model.
"""
import re
import unicodedata
from functools import lru_cache

NOUNS = '''
sword: 剣 つるぎ ソード けん
greatsword: 大剣
dagger: 短剣 ナイフ ダガー
katana: 刀 日本刀 かたな
spear: 槍 やり スピア ランス
battle axe: 斧 おの アックス 戦斧
bow: 弓 ゆみ
bow and arrow: 弓矢 弓と矢
arrow: 矢
crossbow: ボウガン クロスボウ
wizard staff: 杖 つえ 魔法使いの杖 ロッド
magic wand: 魔法の杖 ワンド 魔法のステッキ
hammer: ハンマー 金づち 金槌 トンカチ
mace: メイス 棍棒 こん棒
pickaxe: つるはし ツルハシ ピッケル
shovel: シャベル スコップ
fishing rod: 釣り竿 釣竿 つりざお
gun: 銃 拳銃 ピストル
cannon: 大砲
boomerang: ブーメラン
shuriken: 手裏剣
whip: 鞭 ムチ
scythe: 鎌 大鎌
shield: 盾 たて シールド
armor: 鎧 よろい アーマー
helmet: 兜 かぶと ヘルメット
gauntlets: 籠手 小手 ガントレット
gloves: 手袋 グローブ
boots: ブーツ 長靴 靴 くつ
cape: マント
robe: ローブ
hat: 帽子 ぼうし
wizard hat: 魔法使いの帽子 とんがり帽子
ring: 指輪 リング
necklace: 首飾り ネックレス ペンダント
crown: 王冠 冠 かんむり
backpack: リュック リュックサック バックパック
potion bottle: 薬瓶 薬びん ポーション ポーションの瓶 薬の瓶 回復薬 魔法の薬
poison potion: 毒薬 毒の瓶
medicinal herb: 薬草 やくそう
spellbook: 魔導書 魔法書 魔法の本 魔術書 グリモワール
book: 本 書物
scroll: 巻物 スクロール まきもの
treasure map: 宝の地図
map: 地図
letter envelope: 手紙 封筒
treasure chest: 宝箱 たからばこ
key: 鍵 かぎ カギ
padlock: 錠前 南京錠
coin: コイン 硬貨
gold coin: 金貨
silver coin: 銀貨
money bag: 金袋 お金の袋 財布
gem: 宝石 ジュエル ほうせき
crystal: 水晶 クリスタル 結晶
crystal ball: 水晶玉
diamond: ダイヤ ダイヤモンド
ruby gem: ルビー
sapphire gem: サファイア
emerald gem: エメラルド
ore: 鉱石
gold ingot: 金塊 金の延べ棒 インゴット
torch: 松明 たいまつ トーチ
lantern: ランタン 提灯
candle: ろうそく ロウソク 蝋燭 キャンドル
campfire: 焚き火 焚火 たき火 たきび かがり火 キャンプファイヤー
bomb: 爆弾 ばくだん
barrel: 樽 たる タル
wooden crate: 木箱
clay pot: 壺 壷 つぼ ツボ
bucket: バケツ
bag: 袋 ふくろ カバン 鞄
rope: ロープ 縄
apple: りんご リンゴ 林檎
banana: バナナ
grapes: ぶどう ブドウ 葡萄
strawberry: いちご イチゴ 苺
cherry: さくらんぼ サクランボ
orange fruit: みかん ミカン オレンジ
watermelon: すいか スイカ
carrot: にんじん ニンジン 人参
pumpkin: かぼちゃ カボチャ
radish: 大根
tomato: トマト
bread: パン
meat on the bone: 肉 骨付き肉 骨つき肉 お肉
steak: ステーキ
cheese: チーズ
mushroom: きのこ キノコ 茸
fish: 魚 さかな
milk bottle: 牛乳 ミルク
egg: 卵 たまご 玉子 タマゴ
cake: ケーキ
rice ball: おにぎり
sushi: 寿司 すし
candy: キャンディ 飴 あめ
slime: スライム
goblin: ゴブリン
orc: オーク
ogre: オーガ
troll: トロール
skeleton: 骸骨 がいこつ ガイコツ スケルトン 骨の兵士
skull: どくろ ドクロ 髑髏 頭蓋骨
zombie: ゾンビ
ghost: 幽霊 おばけ オバケ お化け ゴースト ゆうれい
bat: こうもり コウモリ 蝙蝠
spider: 蜘蛛 クモ くも
snake: 蛇 へび ヘビ
wolf: 狼 おおかみ オオカミ
bear: 熊 くま クマ
dragon: ドラゴン 竜 龍
baby dragon: 子どもドラゴン 子ドラゴン ドラゴンの子ども
golem: ゴーレム
demon: 悪魔 デーモン
demon king: 魔王
witch: 魔女
vampire: 吸血鬼 ヴァンパイア バンパイア
mummy: ミイラ
mimic chest: ミミック
hero: 勇者 主人公
knight: 騎士 ナイト
soldier: 兵士 戦士
wizard: 魔法使い 魔術師 魔道士 魔導士 ウィザード
priest: 僧侶 神官
thief: 盗賊 シーフ 泥棒
archer: 弓使い 狩人 アーチャー
ninja: 忍者 ニンジャ
samurai: 侍 サムライ 武士
pirate: 海賊
king: 王様 王 国王
queen: 女王 女王様
princess: 姫 お姫様 プリンセス 王女
villager: 村人
merchant: 商人
robot: ロボット
fairy: 妖精 フェアリー
angel: 天使
cat: 猫 ねこ ネコ
dog: 犬 いぬ イヌ
rabbit: うさぎ ウサギ 兎
fox: 狐 きつね キツネ
horse: 馬 うま
cow: 牛 うし
pig: 豚 ぶた ブタ
chicken: 鶏 にわとり ニワトリ
bird: 鳥 小鳥
owl: ふくろう フクロウ 梟
penguin: ペンギン
frog: 蛙 カエル かえる
turtle: 亀 カメ
crab: 蟹 カニ
octopus: たこ タコ 蛸
butterfly: 蝶 ちょうちょ 蝶々
tree: 木 樹 樹木
pine tree: 松 松の木 もみの木
cherry blossom tree: 桜 桜の木
palm tree: ヤシの木
tree stump: 切り株 切株
rock: 岩 石
grass: 草 草むら 茂み
flower: 花 お花
rose: バラ 薔薇
sunflower: ひまわり ヒマワリ
clover leaf: クローバー 四つ葉のクローバー
cactus: サボテン
leaf: 葉 葉っぱ
house: 家 民家 小屋
castle: 城 お城
tower: 塔
water well: 井戸
bridge: 橋
gate: 門
wooden door: 扉 ドア 木の扉
cave entrance: 洞窟 ほら穴
gravestone: 墓石 お墓 墓
wooden sign: 看板 立て札 立札
fence: 柵 フェンス
tent: テント
windmill: 風車 風車小屋
lighthouse: 灯台
fountain: 噴水
statue: 石像 像
ship: 船 帆船
hot air balloon: 気球 熱気球
minecart: トロッコ
heart: ハート 心臓
star: 星 スター
moon: 月 三日月
sun: 太陽
cloud: 雲
fire: 炎 火 ほのお
snowflake: 雪の結晶
ice: 氷
ice crystal: 氷の結晶
fireball: 火の玉 ファイアボール
snowman: 雪だるま
lightning bolt: 雷 稲妻 いなずま
tornado: 竜巻
water drop: 水滴 しずく 雫
explosion: 爆発
hourglass: 砂時計
clock: 時計
feather: 羽根 羽 はね
wings: 翼
bone: 骨
claw: 爪
fang: 牙
gear: 歯車 ギア
telescope: 望遠鏡
magnifying glass: 虫眼鏡 虫めがね ルーペ
compass: 羅針盤 方位磁石 コンパス
drum: 太鼓
flute: 笛
bell: 鈴 ベル 鐘
harp: ハープ 竪琴
trophy: トロフィー 優勝カップ
flag: 旗
gift box: プレゼント プレゼント箱 贈り物
chair: 椅子 いす イス
table: 机 テーブル
bed: ベッド
RPG icon style: RPGのアイコン風 RPGアイコン風 RPG風 ゲームのアイコン風
pixel art style: ドット絵風 ドット絵
cute style: かわいい感じ かわいく
magic circle: 魔法陣
portal: ポータル ワープゲート
'''

MODIFIERS = '''
red: 赤い 赤色の 赤の 真っ赤な 赤
blue: 青い 青色の 青の 真っ青な 青
green: 緑の 緑色の 緑 みどりの
yellow: 黄色い 黄色の 黄色
orange: オレンジ色の 橙色の
purple: 紫の 紫色の 紫 むらさきの
pink: ピンクの ピンク色の ピンク 桃色の
white: 白い 白色の 白の 真っ白な 白
black: 黒い 黒色の 黒の 真っ黒な 黒
brown: 茶色い 茶色の
gray: 灰色の グレーの
golden: 金色の 金の 黄金の 金ピカの
silver: 銀色の 銀の
bronze: 銅の 青銅の ブロンズの
iron: 鉄の 鋼の 鋼鉄の
wooden: 木の 木製の
stone: 石の 石でできた
leather: 革の 皮の
bone: 骨の
glass: ガラスの
crystal: 水晶の クリスタルの
ice: 氷の
fire: 炎の 火の
lightning: 雷の
poison: 毒の
magic: 魔法の
holy: 聖なる 光の
cursed: 呪われた 呪いの
dark: 闇の 暗黒の
rainbow: 虹色の にじ色の
glowing: 光る 輝く 光っている
burning: 燃える 燃えている
frozen: 凍った
old: 古い 古びた 古代の 昔の
broken: 壊れた 折れた 割れた
big: 大きな 大きい でかい 巨大な
small: 小さな 小さい ちいさな ちびの
round: 丸い まるい
long: 長い
sharp: するどい 鋭い
cute: かわいい 可愛い かわいらしい
scary: こわい 怖い 恐ろしい
smiling: 笑顔の 笑っている にこにこした
sleeping: 眠っている 寝ている 眠る
flying: 飛んでいる 空飛ぶ 飛ぶ
open: 開いた 開いている 空いた
'''


def _read(text):
    words = {}
    for line in text.strip().splitlines():
        english, japanese = line.split(': ')
        for word in japanese.split():
            if word in words:
                raise ValueError(f'{word} is listed twice')
            words[word] = english
    return words


NOUNS, MODIFIERS = _read(NOUNS), _read(MODIFIERS)
_PREFIXES = sorted(MODIFIERS, key=len, reverse=True)
_JOINS = (
    (r'を(?:持った|持つ|持っている|もった)', '{1} holding {0}'),
    (r'を(?:かぶった|かぶっている|着た|着ている|つけた|身につけた)', '{1} wearing {0}'),
    (r'に(?:乗った|乗っている|のった)', '{1} riding {0}'),
    (r'、', '{0}, {1}'),
    (r'と', '{0} and {1}'),
)


@lru_cache(maxsize=4096)
def _phrase(text):
    if text in NOUNS:
        return NOUNS[text]
    return _join(text, _JOINS) or _modified(text) or _join(text, ((r'の', '{0} {1}'),))


def _modified(text):
    for word in _PREFIXES:
        if text.startswith(word) and (rest := _phrase(text[len(word):].lstrip('、 '))):
            return f'{MODIFIERS[word]} {rest}'
    return None


def _join(text, joins):
    for pattern, english in joins:
        for match in re.finditer(pattern, text):
            first, second = _phrase(text[:match.start()]), _phrase(text[match.end():])
            if first and second:
                return english.format(first, second)
    return None


def translate(prompt):
    """Return English when every word is known, otherwise None."""
    text = unicodedata.normalize('NFKC', prompt).strip().rstrip('。.!！ ')
    return _phrase(text) if len(text) <= 40 else None


def split(prompt):
    """Return the parts of a prompt and the English for each known part."""
    if known := translate(prompt):
        return [prompt], [known]
    parts = [part.strip() for part in re.split('[、,，。]', prompt) if part.strip()]
    words = [translate(part) for part in parts]
    # Without a known part, the model does better with the whole sentence.
    return (parts, words) if any(words) else ([prompt], [None])
