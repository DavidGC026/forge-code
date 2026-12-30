export function defineForgeTheme(monaco: typeof import('monaco-editor')) {
  // The five lights of the Xiuhcóatl desktop become the syntax palette, on the
  // black wine surface of the workbench. Violet comes from the Disaylix mark.
  //   Carmine  #FF7085 — keywords / tags / control flow
  //   Gold     #F0CF8B — strings / attribute values
  //   Violet   #D5B1FF — functions / methods
  //   Blue     #88DCFF — types / classes
  //   Amber    #FFB175 — numbers / constants
  //   Jade     #7CE8BD — regular expressions / escapes
  //   Peach    #F7C3A3 — attributes / properties / parameters
  //   Ivory    #EFDFD7 — identifiers / default text
  //   Sand     #D9C3B8 — operators / punctuation
  //   Ash      #A38F88 — comments
  monaco.editor.defineTheme('forge-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      // Default text
      { token: '', foreground: 'EFDFD7', background: '181015' },

      // Comments — warm ash
      { token: 'comment', foreground: 'A38F88', fontStyle: 'italic' },
      { token: 'comment.html', foreground: 'A38F88', fontStyle: 'italic' },
      { token: 'comment.block', foreground: 'A38F88', fontStyle: 'italic' },
      { token: 'comment.line', foreground: 'A38F88', fontStyle: 'italic' },

      // Keywords — carmine (control flow, declarations)
      { token: 'keyword', foreground: 'FF7085' },
      { token: 'keyword.control', foreground: 'FF7085' },
      { token: 'keyword.operator', foreground: 'D9C3B8' },
      { token: 'storage', foreground: 'FF7085' },
      { token: 'storage.type', foreground: 'FF7085' },
      { token: 'storage.modifier', foreground: 'FF7085' },

      // HTML / XML / template tags — carmine
      { token: 'tag', foreground: 'FF7085' },
      { token: 'tag.html', foreground: 'FF7085' },
      { token: 'tag.xml', foreground: 'FF7085' },
      { token: 'metatag', foreground: 'FF7085' },
      { token: 'metatag.content.html', foreground: 'FF7085' },
      { token: 'metatag.html', foreground: 'FF7085' },
      { token: 'metatag.xml', foreground: 'FF7085' },

      // Attributes / properties / keys — peach
      { token: 'attribute.name', foreground: 'F7C3A3' },
      { token: 'attribute.name.html', foreground: 'F7C3A3' },
      { token: 'tag.attribute.name', foreground: 'F7C3A3' },
      { token: 'attribute.name.css', foreground: 'F7C3A3' },
      { token: 'property', foreground: 'F7C3A3' },
      { token: 'property.json', foreground: 'F7C3A3' },
      { token: 'key', foreground: 'F7C3A3' },
      { token: 'key.json', foreground: 'F7C3A3' },

      // Strings / attribute values — gold
      { token: 'string', foreground: 'F0CF8B' },
      { token: 'string.html', foreground: 'F0CF8B' },
      { token: 'string.value', foreground: 'F0CF8B' },
      { token: 'string.quote', foreground: 'F0CF8B' },
      { token: 'string.escape', foreground: '7CE8BD' },
      { token: 'attribute.value', foreground: 'F0CF8B' },
      { token: 'attribute.value.html', foreground: 'F0CF8B' },
      { token: 'attribute.value.xml', foreground: 'F0CF8B' },
      { token: 'string.value.json', foreground: 'F0CF8B' },
      { token: 'regexp', foreground: '7CE8BD' },

      // Template / delimiters — sand (so carmine tokens pop)
      // (covers Liquid/Jinja {% %} {{ }} as well as generic delimiters)
      { token: 'delimiter', foreground: 'D9C3B8' },
      { token: 'delimiter.html', foreground: 'D9C3B8' },
      { token: 'delimiter.xml', foreground: 'D9C3B8' },
      { token: 'delimiter.bracket', foreground: 'D9C3B8' },
      { token: 'delimiter.parenthesis', foreground: 'D9C3B8' },
      { token: 'delimiter.square', foreground: 'D9C3B8' },
      { token: 'delimiter.curly', foreground: 'D9C3B8' },
      { token: 'delimiter.angle', foreground: 'D9C3B8' },
      { token: 'delimiter.template', foreground: 'FF7085' },
      { token: 'meta.tag.template', foreground: 'FF7085' },
      { token: 'string.template', foreground: 'F0CF8B' },
      { token: 'punctuation.definition.template', foreground: 'FF7085' },

      // Variables / identifiers — ivory
      { token: 'identifier', foreground: 'EFDFD7' },
      { token: 'variable', foreground: 'EFDFD7' },
      { token: 'variable.parameter', foreground: 'EFDFD7' },
      { token: 'variable.other', foreground: 'EFDFD7' },
      { token: 'variable.predefined', foreground: 'EFDFD7' },

      // Functions / methods — violet
      { token: 'function', foreground: 'D5B1FF' },
      { token: 'function.declaration', foreground: 'D5B1FF', fontStyle: 'bold' },
      { token: 'method.declaration', foreground: 'D5B1FF', fontStyle: 'bold' },
      { token: 'variable.readonly', foreground: 'FFB175' },
      { token: 'parameter', foreground: 'F7C3A3' },
      { token: 'enum', foreground: '88DCFF' },
      { token: 'interface', foreground: '88DCFF' },
      { token: 'struct', foreground: '88DCFF' },
      { token: 'enumMember', foreground: 'FFB175' },
      { token: 'support.function', foreground: 'D5B1FF' },
      { token: 'entity.name.function', foreground: 'D5B1FF' },
      { token: 'method', foreground: 'D5B1FF' },

      // Numbers — amber
      { token: 'number', foreground: 'FFB175' },
      { token: 'number.hex', foreground: 'FFB175' },
      { token: 'number.float', foreground: 'FFB175' },
      { token: 'constant.numeric', foreground: 'FFB175' },
      { token: 'constant', foreground: 'FFB175' },
      { token: 'constant.language', foreground: 'FFB175' },

      // Types / classes — blue
      { token: 'type', foreground: '88DCFF' },
      { token: 'type.identifier', foreground: '88DCFF' },
      { token: 'class', foreground: '88DCFF' },
      { token: 'entity.name.class', foreground: '88DCFF' },
      { token: 'entity.name.type', foreground: '88DCFF' },
      { token: 'support.class', foreground: '88DCFF' },
      { token: 'support.type', foreground: '88DCFF' },
      { token: 'namespace', foreground: '88DCFF' },

      // Operators — sand
      { token: 'operator', foreground: 'D9C3B8' },
      { token: 'operator.sql', foreground: 'D9C3B8' },

      // CSS-specific
      { token: 'attribute.value.css', foreground: 'F0CF8B' },
      { token: 'attribute.value.unit.css', foreground: 'FFB175' },
      { token: 'attribute.value.number.css', foreground: 'FFB175' },
      { token: 'attribute.value.hex.css', foreground: 'FFB175' },

      // Markdown
      { token: 'emphasis', fontStyle: 'italic' },
      { token: 'strong', fontStyle: 'bold' },

      // Errors
      { token: 'invalid', foreground: 'FF8896' },
    ],
    colors: {
      // Editor surface
      'editor.background': '#181015',
      'editor.foreground': '#EFDFD7',
      'focusBorder': '#FFD881',

      // Cursor & selection
      'editorCursor.foreground': '#FFD881',
      'editor.selectionBackground': '#FFD88138',
      'editor.inactiveSelectionBackground': '#FFD88120',
      'editor.selectionHighlightBackground': '#FFD8811F',
      'editor.wordHighlightBackground': '#FFD8811C',
      'editor.wordHighlightStrongBackground': '#FFD8812E',
      'editor.findMatchBackground': '#EE234766',
      'editor.findMatchHighlightBackground': '#EE234738',

      // Line numbers / gutter
      'editorLineNumber.foreground': '#8A756E',
      'editorLineNumber.activeForeground': '#FFD881',
      'editorGutter.background': '#181015',

      // Current line
      'editor.lineHighlightBackground': '#FFE3A30B',
      'editor.lineHighlightBorder': '#00000000',

      // Whitespace / indent guides
      'editorWhitespace.foreground': '#4A3633',
      'editorIndentGuide.background': '#35252A',
      'editorIndentGuide.activeBackground': '#E7C66A70',

      // Brackets
      'editorBracketMatch.background': '#FFD88122',
      'editorBracketMatch.border': '#FFD88188',
      'editorBracketHighlight.foreground1': '#FFD881',
      'editorBracketHighlight.foreground2': '#D5B1FF',
      'editorBracketHighlight.foreground3': '#88DCFF',
      'editorBracketHighlight.unexpectedBracket.foreground': '#FF8896',

      // Diagnostics
      'editorError.foreground': '#FF667B',
      'editorWarning.foreground': '#FFCA70',
      'editorInfo.foreground': '#88DCFF',

      // Widgets, menus and lists
      'editorWidget.background': '#1E1318',
      'editorWidget.border': '#6B5137',
      'editorSuggestWidget.background': '#1E1318',
      'editorSuggestWidget.border': '#6B5137',
      'editorSuggestWidget.selectedBackground': '#46352F',
      'editorSuggestWidget.selectedForeground': '#FFF5E6',
      'editorSuggestWidget.highlightForeground': '#FFD881',
      'editorSuggestWidget.focusHighlightForeground': '#FFD881',
      'editorHoverWidget.background': '#1E1318',
      'editorHoverWidget.border': '#6B5137',
      'input.background': '#0D080B',
      'input.border': '#6B5137',
      'inputOption.activeBackground': '#FFD88133',
      'inputOption.activeBorder': '#FFD881',
      'menu.background': '#1E1318',
      'menu.foreground': '#EFDFD7',
      'menu.border': '#6B5137',
      'menu.selectionBackground': '#46352F',
      'menu.selectionForeground': '#FFD881',
      'menu.separatorBackground': '#3E2C2B',
      'list.hoverBackground': '#FFE3A312',
      'list.focusHighlightForeground': '#FFD881',
      'list.highlightForeground': '#FFD881',
      'peekView.border': '#E7C66A',
      'peekViewEditor.background': '#120B0F',
      'peekViewResult.background': '#1E1318',
      'peekViewTitle.background': '#221519',

      // Scrollbars
      'scrollbarSlider.background': '#E7C66A1F',
      'scrollbarSlider.hoverBackground': '#E7C66A45',
      'scrollbarSlider.activeBackground': '#E7C66A66',

      // Minimap / overview
      'minimap.background': '#181015',
      'minimap.errorHighlight': '#FF8896A0',
      'minimap.warningHighlight': '#FFCA70A0',
      'editorOverviewRuler.border': '#181015',
      'editorOverviewRuler.errorForeground': '#FF8896',
      'editorOverviewRuler.warningForeground': '#FFCA70',
      'editorOverviewRuler.infoForeground': '#88DCFF',

      // Comparisons
      'diffEditor.insertedTextBackground': '#7CE8BD2B',
      'diffEditor.removedTextBackground': '#FF667B30',
      'diffEditor.insertedLineBackground': '#7CE8BD14',
      'diffEditor.removedLineBackground': '#FF667B17',
      'diffEditor.diagonalFill': '#3E2C2B80',
    },
  });
}
