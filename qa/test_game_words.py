import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import game_words

KNOWN = {
    '盾': 'shield', 'きのこ': 'mushroom', 'おばけ': 'ghost', 'スライム': 'slime', '魔法の杖': 'magic wand', '魔法使いの杖': 'wizard staff',
    '古い魔導書': 'old spellbook', '赤い薬瓶': 'red potion bottle', '木の盾': 'wooden shield', '黒猫': 'black cat',
    '小さな赤いきのこ': 'small red mushroom', '青い宝石。': 'blue gem', ' 金色の鍵 ': 'golden key',
    'きのこの家': 'mushroom house', '月とこうもり': 'moon and bat', '剣を持った骸骨': 'skeleton holding sword',
    '赤い帽子をかぶったおばけ': 'ghost wearing red hat', '氷の剣を持った青い騎士': 'blue knight holding ice sword',
}


class GameWords(unittest.TestCase):
    def test_known_prompts(self):
        for prompt, english in KNOWN.items():
            with self.subTest(prompt):
                self.assertEqual(game_words.translate(prompt), english)

    def test_leaves_other_prompts_to_the_model(self):
        for prompt in ('', '赤い', '黒板', '公園で遊ぶ猫', '宝石がついた剣', 'golden key', 'の', '剣の', '赤い' * 30):
            with self.subTest(prompt):
                self.assertIsNone(game_words.translate(prompt))


if __name__ == '__main__':
    unittest.main()
