package jp.kabosu.engine

import kotlin.random.Random
import kotlinx.serialization.Serializable

@Serializable
data class ChoiceSet(val options: List<String>, val correctIndex: Int)

/**
 * Reuse the book's distractors across senses. Groups list reviewed peers by stable
 * ID, keeping the text in the book. For new entries, check each pair in both
 * directions for synonyms and alternate meanings, then extend ChoiceBankTest.
 */
class ChoiceBank(curriculum: Curriculum) {
    private data class Pool(val japanese: List<String>, val english: List<String>)

    private val pools = mutableMapOf<String, Pool>()

    init {
        val japanese = curriculum.senses.flatMapTo(hashSetOf()) { it.distractors_ja }
        val english = curriculum.senses.flatMapTo(hashSetOf()) { it.distractors_en }
        fun lookup(id: Int) = curriculum.byId["kabosu-s" + id.toString().padStart(4, '0')]

        // Preserve the original, context-specific contrasts (e.g. all four answers
        // share a number). For a partial legacy book, keep its original validated
        // choices whenever there are too few peers in the group.
        val original = setOf(11, 19, 25, 46, 53, 85, 102, 103, 127, 215, 217, 355, 730, 900)
        fun group(vararg ids: Int, extra: IntArray = intArrayOf()) {
            val peers = ids.toList().mapNotNull(::lookup)
            // Standalone English answers are mostly absent from the old distractor
            // lists. Mix those headwords with additional audited single words.
            val words = extra.toList().mapNotNull(::lookup)
            for (id in ids) {
                if (id in original) continue
                val target = lookup(id) ?: continue
                val others = peers.filterNot { it.sense_id == target.sense_id }
                val ja = (others + words).map { it.meaning_ja }.filter { it in japanese }
                val en = others.map { it.englishAnswer }.filter { it in english || ' ' !in it } +
                    words.map { it.lemma }.filter { it in english }
                if (ja.size >= 3 && en.size >= 3) {
                    pools[target.sense_id] = Pool(ja, en)
                }
            }
        }

        // Nouns
        group(1, 26, 30, 33, 65, 73, 89, extra = intArrayOf(172, 446, 150))
        group(6, 35, 48, 49, 63, 64, 66, 70, extra = intArrayOf(159, 376, 476))
        group(15, 23, 68, 69, 86, 91, 93, extra = intArrayOf(289, 344, 108))
        group(41, 54, 57, 67, 84, 87, 88, 92, extra = intArrayOf(470, 367, 348))
        group(43, 45, 55, 58, 61, 71, 90, extra = intArrayOf(345, 104, 366))
        group(4, 350, 358, 517, 585, 747, 934)
        group(8, 103, 149, 257, 288, 429, 531, 871)
        group(10, 107, 635, 772, 776, 782, 954)
        group(17, 137, 155, 268, 360, 380, 405, 542)
        group(19, 24, 112, 140, 206, 515, 789, 926)
        group(21, 265, 269, 581, 600, 725, 945)
        group(50, 277, 279, 281, 356, 372, 620)
        group(52, 178, 252, 389, 470, 569, 706, 843)
        group(53, 119, 251, 258, 582, 632, 704, 923)
        group(60, 123, 133, 139, 142, 154, 344)
        group(85, 101, 151, 158, 159, 264, 267, 816)
        group(104, 150, 189, 422, 702, 937, 967)
        group(105, 118, 287, 343, 369, 736, 910, 922)
        group(106, 176, 446, 456, 489, 626, 866, 900)
        group(108, 231, 362, 409, 434, 496, 806, 943)
        group(113, 513, 770, 886, 907, 982, 992)
        group(116, 171, 195, 492, 713, 834, 902)
        group(117, 153, 182, 516, 579, 734, 750, 752)
        group(120, 386, 426, 476, 512, 924, 958, 975)
        group(121, 262, 364, 525, 617, 618, 936, 953)
        group(122, 124, 387, 483, 524, 608, 798, 883)
        group(125, 180, 266, 436, 445, 457, 728, 909)
        group(128, 186, 504, 526, 550, 610, 877)
        group(134, 379, 435, 592, 709, 790, 831, 968)
        group(141, 289, 347, 367, 368, 442, 783, 812)
        group(143, 172, 438, 465, 499, 862, 927)
        group(144, 161, 183, 190, 200, 494, 905)
        group(148, 156, 354, 382, 754, 815, 948)
        group(152, 348, 485, 622, 753, 759, 890, 896)
        group(157, 274, 357, 411, 548, 625, 634, 771)
        group(163, 861, 915, 925, 931, 961, 985)
        group(165, 179, 230, 480, 823, 827, 876)
        group(168, 263, 290, 291, 400, 701, 825)
        group(170, 181, 270, 549, 557, 824, 844, 981)
        group(175, 256, 346, 377, 527, 850, 911, 966)
        group(187, 253, 260, 286, 359, 427, 755, 963)
        group(205, 551, 717, 807, 835, 867, 944)
        group(207, 259, 383, 584, 599, 655, 841, 995)
        group(232, 378, 466, 474, 732, 903, 904)
        group(250, 278, 283, 285, 449, 565, 716)
        group(271, 272, 349, 546, 613, 711, 788)
        group(273, 351, 576, 604, 762, 766, 929)
        group(284, 408, 522, 558, 718, 765, 832)
        group(345, 363, 486, 500, 532, 897, 932)
        group(352, 381, 412, 637, 712, 764, 921)
        group(353, 361, 440, 472, 495, 648, 781, 918)
        group(355, 365, 374, 402, 502, 587, 742, 839)
        group(366, 376, 538, 559, 640, 833, 965)
        group(384, 403, 643, 650, 714, 731, 733, 885)
        group(530, 534, 574, 593, 730, 875, 899)

        // Verbs
        group(7, 16, 28, 36, 38, 42, 46, 51, extra = intArrayOf(203, 225, 240))
        group(11, 22, 34, 47, 56, 76, 81, extra = intArrayOf(223, 460, 469))
        group(18, 31, 37, 40, 75, 79, 82, 83, extra = intArrayOf(511, 493, 454))
        group(20, 27, 32, 44, 62, 77, 80, extra = intArrayOf(216, 221, 490))
        group(2, 188, 276, 441, 563, 869, 908)
        group(3, 102, 110, 115, 169, 235, 459)
        group(5, 233, 242, 249, 416, 421, 603)
        group(9, 78, 241, 455, 810, 887, 1000)
        group(25, 214, 453, 590, 598, 616, 724, 727)
        group(126, 194, 415, 505, 514, 541, 651, 803)
        group(127, 135, 174, 192, 199, 606, 849, 998)
        group(136, 197, 247, 413, 471, 780, 800)
        group(138, 164, 167, 473, 479, 596, 735)
        group(145, 160, 420, 739, 748, 828, 868)
        group(166, 394, 424, 448, 628, 719, 976)
        group(173, 325, 393, 425, 540, 830, 873, 999)
        group(193, 229, 243, 493, 544, 573, 991)
        group(196, 282, 395, 454, 510, 591, 605, 933)
        group(203, 225, 439, 452, 663, 723, 820)
        group(204, 238, 275, 777, 836, 914, 916, 950)
        group(208, 234, 406, 432, 481, 721, 778, 973)
        group(209, 218, 417, 611, 654, 848, 881, 894)
        group(210, 390, 419, 503, 609, 633, 989)
        group(211, 217, 221, 475, 745, 749, 760, 984)
        group(212, 410, 430, 477, 547, 614, 636, 751)
        group(213, 245, 437, 467, 469, 741, 784, 962)
        group(215, 244, 391, 461, 829, 891, 919)
        group(216, 261, 423, 535, 560, 657, 838, 874)
        group(219, 226, 246, 443, 462, 580, 652, 854)
        group(220, 240, 460, 646, 796, 846, 983)
        group(222, 392, 545, 761, 793, 888, 964)
        group(223, 497, 506, 583, 615, 619, 639, 661)
        group(224, 228, 528, 594, 665, 763, 863, 939)
        group(227, 428, 451, 521, 658, 729, 795, 859)
        group(236, 239, 501, 536, 775, 814, 912, 951)
        group(385, 431, 468, 491, 543, 601, 769)
        group(388, 404, 407, 418, 662, 758, 774, 895)
        group(401, 511, 624, 705, 707, 870, 930, 942)
        group(490, 649, 768, 797, 852, 853, 978, 990)
        group(539, 566, 629, 666, 703, 710, 969, 977)

        // Adjectives and determiners
        group(12, 13, 39, 74, 96, 97, extra = intArrayOf(484, 458, 335))
        group(14, 59, 72, 94, 95, 98, extra = intArrayOf(464, 333, 508))
        group(29, 303, 334, 373, 572, 738, 746, 819)
        group(109, 533, 631, 726, 804, 808, 906, 928)
        group(111, 321, 433, 555, 660, 822, 959)
        group(114, 185, 567, 575, 813, 864, 986)
        group(162, 191, 237, 519, 561, 589, 602)
        group(201, 338, 523, 612, 621, 811, 818, 955)
        group(254, 341, 444, 478, 722, 889, 980)
        group(255, 571, 641, 708, 756, 802, 845, 847)
        group(280, 554, 757, 779, 809, 913, 993)
        group(302, 309, 331, 335, 856, 898, 920)
        group(304, 336, 744, 860, 879, 941, 949, 970)
        group(305, 326, 332, 342, 737, 826, 917)
        group(306, 308, 529, 767, 787, 940, 956, 957)
        group(307, 339, 553, 715, 851, 935, 952)
        group(323, 324, 330, 337, 588, 840, 994)
        group(327, 464, 508, 537, 627, 645, 901)
        group(328, 484, 577, 642, 743, 880, 946, 987)
        group(333, 458, 647, 664, 740, 801, 805, 938)
        group(340, 518, 578, 792, 892, 974, 997)
        group(370, 447, 520, 562, 794, 857, 878, 947)
        group(414, 487, 488, 498, 799, 821, 882)
        group(450, 564, 568, 586, 653, 817, 872, 979)
        group(720, 791, 837, 855, 858, 960, 971, 988)

        // Adverbial expressions
        group(99, 100, extra = intArrayOf(509, 507, 312, 482))
        group(131, 132, 314, 463, 678, 695, 700, 972)
        group(147, 315, 482, 669, 677, 697, 884, 893)
        group(184, 292, 397, 644, 656, 659, 699, 842)
        group(202, 312, 322, 396, 399, 507, 552, 786)
        group(293, 371, 398, 570, 667, 668, 696, 698)
        group(310, 311, 320, 509, 556, 597, 623, 638)
        group(313, 595, 607, 630, 676, 785, 865, 996)

        // Prepositions and conjunctions
        group(129, 198, 316, 679, 684, 689, 692)
        group(130, 177, 301, 329, 675, 682, 683)
        group(146, 298, 673, 680, 685, 690, 691)
        group(248, 295, 297, 300, 317, 681, 687, 773)
        group(294, 299, 319, 375, 671, 672, 694)
        group(296, 318, 670, 674, 686, 688, 693)
    }

    internal fun distractors(sense: Sense, format: Format): List<String> {
        val pool = pools[sense.sense_id]
        return when (format) {
            Format.en_ja -> pool?.japanese ?: sense.distractors_ja
            Format.ja_en -> pool?.english ?: sense.distractors_en
            else -> error("Expected a translation question")
        }
    }

    fun draw(sense: Sense, format: Format, random: Random): ChoiceSet {
        val index = random.nextInt(4)
        val answer = if (format == Format.en_ja) sense.meaning_ja else sense.englishAnswer
        val options = distractors(sense, format).shuffled(random).take(3).toMutableList()
        if (index < 3) options[index] = answer
        options += "どれでもない"
        return ChoiceSet(options, index)
    }
}
