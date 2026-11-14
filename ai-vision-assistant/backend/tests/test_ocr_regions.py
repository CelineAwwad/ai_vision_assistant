from unittest.mock import patch

import cv2
import numpy as np
import pytest

from app.ocr import (_arabic_reading_order, _prepare_image, extract_text,
                     find_text_region)


def graphic(background=255, ink=0):
    image = np.full((500, 900, 3), background, np.uint8)
    cv2.rectangle(image, (120, 220), (780, 330), (ink,) * 3, -1)
    # Detached top and bottom dots, outside the body rectangle.
    for center in [(260, 180), (700, 180), (170, 370)]:
        cv2.circle(image, center, 12, (ink,) * 3, -1)
    return image


def encoded(image):
    return cv2.imencode('.png', image)[1].tobytes()


@pytest.mark.parametrize('background,ink', [(255, 0), (0, 255)])
def test_automatic_region_includes_detached_dots_and_margin(background, ink):
    region = find_text_region(graphic(background, ink))
    assert region is not None
    x0, y0, x1, y1 = region
    assert 0 <= x0 < 120 and 780 < x1 <= 900
    assert 0 <= y0 < 168 and 382 < y1 <= 500


def test_checkerboard_background_keeps_dots():
    image = graphic()
    checker = (np.indices(image.shape[:2]).sum(axis=0) // 16 % 2) == 0
    image[checker & (image[:, :, 0] == 255)] = 230
    assert find_text_region(image) is not None


def test_border_artifact_does_not_expand_crop():
    image = graphic()
    cv2.rectangle(image, (0, 0), (8, 4), (0, 0, 0), -1)
    x0, y0, _, _ = find_text_region(image)
    assert x0 > 0 and y0 > 0


@pytest.mark.parametrize('image', [np.full((60, 100, 3), 255, np.uint8),
                                  np.zeros((60, 100, 3), np.uint8)])
def test_blank_images_do_not_propose_text(image):
    assert find_text_region(image) is None


def test_busy_border_defers_to_original_image():
    image = np.tile(np.arange(256, dtype=np.uint8), (120, 1))
    image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
    prepared, offset, scale = _prepare_image(image, True)
    np.testing.assert_array_equal(prepared, image)
    assert offset == (0, 0) and scale == (1, 1)


def test_multiple_lines_are_not_squashed_into_one_crop():
    image = np.full((400, 600, 3), 255, np.uint8)
    cv2.rectangle(image, (100, 60), (450, 100), (0, 0, 0), -1)
    cv2.rectangle(image, (100, 220), (450, 260), (0, 0, 0), -1)
    assert find_text_region(image) is None


def test_crop_resize_is_bounded_and_preserves_aspect_ratio():
    image = graphic()
    region = find_text_region(image)
    prepared, offset, scale = _prepare_image(image, True)
    assert prepared.shape[0] <= 96 and prepared.shape[1] <= 1280
    assert offset == region[:2]
    assert abs(scale[0] / scale[1] - 1) < 0.02


def test_small_region_is_not_enlarged():
    image = np.full((100, 200, 3), 255, np.uint8)
    cv2.rectangle(image, (50, 40), (150, 50), (0, 0, 0), -1)
    _, _, scale = _prepare_image(image, True)
    assert scale == (1, 1)


def test_model_boxes_map_back_to_original_coordinates():
    image = graphic()
    prepared, offset, scale = _prepare_image(image, True)
    h, w = prepared.shape[:2]
    box = [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]]
    with patch('app.ocr.get_ocr_reader') as reader:
        reader.return_value.readtext.return_value = [(box, 'تخرج', 0.9)]
        result = extract_text(encoded(image))
        passed = reader.return_value.readtext.call_args.args[0]
    assert passed.shape == prepared.shape
    expected = np.array(box) * np.array(scale) + np.array(offset)
    np.testing.assert_allclose(result[0]['box'], expected)
    assert np.asarray(result[0]['box'])[:, 0].max() < image.shape[1]


def item(text, x, y=0):
    return {'text': text, 'confidence': 0.9,
            'box': [[x, y], [x+50, y], [x+50, y+20], [x, y+20]]}


def test_arabic_line_orders_boxes_without_reversing_characters():
    left, right = item('المدرسة', 0), item('مكتبة', 80)
    assert _arabic_reading_order([left, right]) == [right, left]


@pytest.mark.parametrize('texts', [('ROOM', '204'), ('مكتبة', 'ROOM'),
                                  ('قاعة ROOM', '204')])
def test_english_and_mixed_lines_keep_engine_order(texts):
    values = [item(texts[0], 0), item(texts[1], 80)]
    assert _arabic_reading_order(values) == values


def test_arabic_lines_do_not_exchange_words_across_lines():
    values = [item('المدرسة', 0), item('مكتبة', 80),
              item('ثانية', 0, 60), item('جملة', 80, 60)]
    assert _arabic_reading_order(values) == [values[1], values[0], values[3], values[2]]


def test_baseline_skips_automatic_proposals_and_ordering():
    image = graphic()
    values = [(item('المدرسة', 0)['box'], 'المدرسة', .9),
              (item('مكتبة', 80)['box'], 'مكتبة', .9)]
    with patch('app.ocr.find_text_region') as proposal, patch('app.ocr.get_ocr_reader') as reader:
        reader.return_value.readtext.return_value = values
        result = extract_text(encoded(image), automatic=False)
        proposal.assert_not_called()
        np.testing.assert_array_equal(reader.return_value.readtext.call_args.args[0], image)
    assert [r['text'] for r in result] == ['المدرسة', 'مكتبة']


def test_substantial_edge_component_falls_back_instead_of_discarding_letters():
    image = graphic()
    cv2.rectangle(image, (0, 200), (40, 300), (0, 0, 0), -1)
    assert find_text_region(image) is None


def test_extreme_aspect_ratio_analysis_does_not_create_zero_dimension():
    image = np.full((8, 10000, 3), 255, np.uint8)
    assert find_text_region(image) is None


def test_english_multiline_orders_top_to_bottom():
    bottom = item('CLASSROOM', 0, 100)
    top = item('204', 70, 30)
    assert _arabic_reading_order([bottom, top]) == [top, bottom]


def test_bilingual_separate_lines_preserve_word_strings():
    english = item('CAFE', 0, 100)
    arabic = item('مقهى', 0, 0)
    assert _arabic_reading_order([english, arabic]) == [arabic, english]


def test_english_single_line_orders_left_to_right():
    left, right = item('Computer', 0), item('Lab 102', 120)
    assert _arabic_reading_order([right, left]) == [left, right]


def test_same_line_mixed_order_is_not_guessed():
    right, left = item('ROOM', 100), item('قاعة', 0)
    assert _arabic_reading_order([right, left]) == [right, left]


def test_multiline_arabic_sorts_lines_then_words():
    top_left, top_right = item('المدرسة', 0), item('مكتبة', 80)
    lower = item('الطابق الثاني', 0, 70)
    assert _arabic_reading_order([lower, top_left, top_right]) == [top_right, top_left, lower]


def test_punctuation_and_numbers_are_not_stripped_or_reversed():
    values = [item('Reception -', 0), item('ROOM-204', 140)]
    assert _arabic_reading_order(values) == values


def test_perspective_bilingual_boxes_with_small_vertical_overlap_are_separate_lines():
    cafe = {'text': 'CAFE', 'confidence': .9,
            'box': [[232,535],[1035,535],[1035,891],[232,891]]}
    arabic = {'text': 'مقهى', 'confidence': .9,
              'box': [[201,307],[1069,80],[1130,427],[262,655]]}
    assert _arabic_reading_order([cafe, arabic]) == [arabic, cafe]


def test_english_lines_with_margin_overlap_keep_top_number_first():
    text = {'text': 'CLASSROOM', 'confidence': .9,
            'box': [[31,153],[268,153],[268,232],[31,232]]}
    number = {'text': '204', 'confidence': .9,
              'box': [[86,98],[192,89],[195,161],[89,170]]}
    assert _arabic_reading_order([text, number]) == [number, text]
