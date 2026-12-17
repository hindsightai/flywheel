"""Tests for the reader of upload-text.md and packaging.md: the layouts the editors have used, and tolerance of the rest."""

import unittest

from fixtures import LONG_TEXT, SHORT_TEXT
from text import parse_text


class TitleTest(unittest.TestCase):
    def test_title_after_a_bold_working_title_label_with_a_note_in_parentheses(self) -> None:
        self.assertEqual(parse_text(LONG_TEXT).title, 'Why Bridges Sway')

    def test_title_inside_the_bold_label(self) -> None:
        text = '**Working title (titles are the title stage\'s, [MEDAA-324](/MEDAA/issues/MEDAA-324)):** Why Elevators Almost Never Fall\n'
        self.assertEqual(parse_text(text).title, 'Why Elevators Almost Never Fall')

    def test_title_under_a_title_heading_skips_the_alternates(self) -> None:
        self.assertEqual(parse_text(SHORT_TEXT).title, 'Why are honeycomb cells hexagons?')

    def test_title_on_a_plain_label_line(self) -> None:
        self.assertEqual(parse_text('Title: A "quoted" title: with a colon\n\nBody').title, 'A "quoted" title: with a colon')

    def test_title_from_the_first_heading_when_nothing_is_labelled(self) -> None:
        self.assertEqual(parse_text('# Upload text: The big box\n\nsome words').title, 'The big box')
        self.assertEqual(parse_text('# Packaging: Why are honeycomb cells hexagons? (honeycomb-hexagons)\n').title,
                         'Why are honeycomb cells hexagons?')

    def test_title_options_are_not_the_title(self) -> None:
        self.assertEqual(parse_text('## Title options\n\n- One\n- Two\n\n# Upload text: Real title\n').title, 'Real title')

    def test_no_title(self) -> None:
        self.assertIsNone(parse_text('just words\nand more').title)


class DescriptionTest(unittest.TestCase):
    def test_description_is_the_fenced_block_after_the_label(self) -> None:
        d = parse_text(LONG_TEXT).description
        assert d is not None
        self.assertTrue(d.startswith('Bridges sway when a crowd'))
        self.assertTrue(d.endswith('@ExampleExplainersHQ'))
        self.assertNotIn('```', d)

    def test_description_under_a_heading_with_a_language_tag_on_the_fence(self) -> None:
        d = parse_text(SHORT_TEXT).description
        assert d is not None
        self.assertTrue(d.startswith('Honeycomb cells are hexagons'))
        self.assertTrue(d.endswith('#ExampleExplainers'))

    def test_description_as_plain_text_up_to_the_next_heading(self) -> None:
        d = parse_text('## Description\n\nOne sentence here.\nAnother line.\n\n## Hashtags\n\n#One\n').description
        self.assertEqual(d, 'One sentence here.\nAnother line.')

    def test_description_on_the_label_line(self) -> None:
        self.assertEqual(parse_text('Description: Inline text.\n').description, 'Inline text.')

    def test_a_lone_fenced_block_is_the_description(self) -> None:
        self.assertEqual(parse_text('Notes\n\n~~~\nthe text\n~~~\n').description, 'the text')

    def test_no_description(self) -> None:
        self.assertIsNone(parse_text('# Title only\n').description)


class HashtagAndTagTest(unittest.TestCase):
    def test_hashtags_from_their_section(self) -> None:
        self.assertEqual(parse_text(SHORT_TEXT).hashtags, ('#Honeycomb', '#Biology', '#ExampleExplainers'))

    def test_hashtags_from_the_last_line_of_the_description(self) -> None:
        text = '## Description\n\n```\nText with #notatag in the middle.\n\n#One #Two #One\n```\n'
        self.assertEqual(parse_text(text).hashtags, ('#One', '#Two'))

    def test_a_markdown_heading_and_a_link_anchor_are_not_hashtags(self) -> None:
        text = '## Description\n\n```\nSee https://example.org/page#top and C#.\n```\n'
        self.assertEqual(parse_text(text).hashtags, ())

    def test_tags_are_split_on_commas(self) -> None:
        self.assertEqual(parse_text(LONG_TEXT).tags, ('bridge resonance', 'mechanical resonance', 'Example Explainers'))

    def test_a_long_form_text_without_hashtags_has_none(self) -> None:
        self.assertEqual(parse_text(LONG_TEXT).hashtags, ())


class ChapterTest(unittest.TestCase):
    def test_chapters_from_the_description(self) -> None:
        found = parse_text(LONG_TEXT).chapters
        self.assertEqual([(c.t, c.name) for c in found],
                         [(0.0, 'A sign on a bridge'), (45.0, 'Why rhythm matters'), (90.0, 'The fix'),
                          (135.0, 'So, can marching break a bridge?')])

    def test_hours_dashes_and_bullets(self) -> None:
        text = '## Description\n\n```\nChapters\n- 0:00 - Start\n* 1:05:30 – Late part\n```\n'
        self.assertEqual([(c.t, c.name) for c in parse_text(text).chapters], [(0.0, 'Start'), (3930.0, 'Late part')])

    def test_table_rows_and_clock_times_inside_prose_are_not_chapters(self) -> None:
        text = ('## Description\n\n```\nIt started at 3:15 in the afternoon.\n```\n\n'
                '| Chapter | Start (s) |\n|---|---|\n| A | 54.2 | 0:54 |\n')
        self.assertEqual(parse_text(text).chapters, ())

    def test_a_short_has_no_chapters(self) -> None:
        self.assertEqual(parse_text(SHORT_TEXT).chapters, ())


if __name__ == '__main__':
    unittest.main()
