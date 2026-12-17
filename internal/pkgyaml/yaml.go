// Package pkgyaml owns the shallow YAML subset reader shared by the package
// grammar (project) and the compiler (pkgcompose). It parses nested block
// maps, block sequences, inline flow maps/sequences and scalars, rejects
// duplicate keys with actionable diagnostics, and never interprets anchors.
package pkgyaml

import (
	"fmt"
	"sort"
	"strings"
)

type Diagnostic struct {
	Path     string `json:"path"`
	Line     int    `json:"line,omitempty"`
	Column   int    `json:"column,omitempty"`
	Severity string `json:"severity"`
	Code     string `json:"code"`
	Message  string `json:"message"`
	Repair   string `json:"repair,omitempty"`
}

// PackageRoot identifies the detected entry point.

type minimalYAMLValue struct {
	scalar string
	_map   map[string]*minimalYAMLValue
	_seq   []*minimalYAMLValue
}

// parseYAML parses the shallow subset of YAML this package needs: nested
// block maps, block sequences ("- " items), inline {k: v} flow maps, [ … ]
// sequences and scalars. It deliberately rejects duplicate keys with a
// diagnostic and returns the root document plus diagnostics.

func (v *minimalYAMLValue) str(key string) string {
	if v == nil || v._map == nil {
		return ""
	}
	if child, ok := v._map[key]; ok && child != nil {
		return child.scalar
	}
	return ""
}

func (v *minimalYAMLValue) child(key string) *minimalYAMLValue {
	if v == nil || v._map == nil {
		return nil
	}
	return v._map[key]
}

// ClassifyPackage detects the entry point and labels every file as
// Learner / Staff / Build. Unknown files are staff-only. Multiple unreferenced
// learning roots are an actionable error.

func parseYAMLMap(text string) (*minimalYAMLValue, []Diagnostic, error) {
	var diags []Diagnostic
	root := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}

	// frame tracks one open block context: a map, plus the ordered key list
	// so a following "- " sequence attaches to the last assigned key.
	type frame struct {
		indent  int
		node    *minimalYAMLValue
		keys    []string
		seqItem *minimalYAMLValue // non-nil while filling a "- {…}" item
	}
	stack := []frame{{indent: -1, node: root}}

	// assignKey writes key → value into the frame's map with duplicate
	// detection and remembers insertion order.
	assignKey := func(f *frame, key, rest string, lineNo int) error {
		if _, dup := f.node._map[key]; dup {
			diags = append(diags, Diagnostic{
				Path: key, Line: lineNo, Severity: "error",
				Code: "DUPLICATE_KEY", Message: fmt.Sprintf("duplicate key %q", key),
				Repair: "remove one of the duplicate key entries",
			})
			return fmt.Errorf("project: duplicate key %q at line %d", key, lineNo)
		}
		if rest == "" {
			child := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
			f.node._map[key] = child
			f.keys = append(f.keys, key)
			return nil
		}
		f.node._map[key] = parseFlowValue(rest)
		f.keys = append(f.keys, key)
		return nil
	}

	// pushMap opens a nested block map as the value of key on frame f.
	pushMap := func(f *frame, key string, indent int) {
		child := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
		f.node._map[key] = child
		f.keys = append(f.keys, key)
		stack = append(stack, frame{indent: indent, node: child})
	}

	maxIndent := 64
	for i, raw := range strings.Split(text, "\n") {
		lineNo := i + 1
		line := strings.TrimRight(raw, "\r")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "---") {
			continue
		}
		indent := len(line) - len(strings.TrimLeft(line, " "))
		if indent > maxIndent {
			return nil, diags, fmt.Errorf("pkgyaml: indentation depth %d exceeds %d at line %d", indent, maxIndent, lineNo)
		}

		// Pop frames until the current indent sits inside the innermost frame
		// with a smaller indent.
		for len(stack) > 1 && indent <= stack[len(stack)-1].indent {
			stack = stack[:len(stack)-1]
		}
		top := &stack[len(stack)-1]

		// Block sequence item. Two valid positions:
		// (a) under a fresh block opened by "key:" (dash indent > key indent):
		//     the empty child map becomes the sequence in place;
		// (b) at the same indent as the key (dash indent == key indent): the
		//     pop loop above already revealed the owner frame and the item
		//     attaches under the last assigned key.
		if trimmed == "-" || strings.HasPrefix(trimmed, "- ") {
			itemText := strings.TrimSpace(strings.TrimPrefix(trimmed, "-"))
			var seqNode *minimalYAMLValue
			if len(top.keys) == 0 && top.seqItem == nil && top.node._map != nil {
				// Case (a): convert the fresh empty block in place.
				if len(top.node._map) != 0 {
					return nil, diags, fmt.Errorf("project: sequence without a parent key at line %d", lineNo)
				}
				top.node._map = nil
				top.node._seq = []*minimalYAMLValue{}
				seqNode = top.node
			} else if top.node._seq != nil {
				// Case (a-continue): the open block was already converted to a
				// sequence by an earlier item at this position.
				seqNode = top.node
			} else if top.seqItem == nil {
				// Case (b): attach under the last assigned key.
				seqKey := top.keys[len(top.keys)-1]
				existing := top.node._map[seqKey]
				if existing != nil && existing._seq != nil {
					seqNode = existing
				} else {
					seqNode = &minimalYAMLValue{_seq: []*minimalYAMLValue{}}
					top.node._map[seqKey] = seqNode
				}
			} else {
				return nil, diags, fmt.Errorf("project: nested sequence inside sequence item at line %d", lineNo)
			}
			if itemText == "" {
				item := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
				seqNode._seq = append(seqNode._seq, item)
				stack = append(stack, frame{indent: indent, node: item, seqItem: item})
			} else if item := parseSequenceItem(itemText); item._map != nil {
				seqNode._seq = append(seqNode._seq, item)
				stack = append(stack, frame{indent: indent, node: item, seqItem: item})
			} else if item := parseFlowValue(itemText); item._map != nil {
				seqNode._seq = append(seqNode._seq, item)
				stack = append(stack, frame{indent: indent, node: item, seqItem: item})
			} else {
				seqNode._seq = append(seqNode._seq, item)
			}
			continue
		}

		key, rest, found := strings.Cut(trimmed, ":")
		if !found {
			return nil, diags, fmt.Errorf("project: expected key: value at line %d", lineNo)
		}
		key = strings.TrimSpace(key)
		rest = strings.TrimSpace(rest)

		// Inside an open sequence item: keys continue that item's map.
		if top.seqItem != nil && indent > top.indent {
			if rest == "" {
				// Nested block under a sequence item key.
				child := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
				top.node._map[key] = child
				top.keys = append(top.keys, key)
				stack = append(stack, frame{indent: indent, node: child})
			} else {
				if err := assignKey(top, key, rest, lineNo); err != nil {
					return nil, diags, err
				}
			}
			continue
		}

		if rest == "" {
			pushMap(top, key, indent)
		} else {
			if err := assignKey(top, key, rest, lineNo); err != nil {
				return nil, diags, err
			}
		}
	}
	return root, diags, nil
}

// parseSequenceItem parses a plain "key: value" dash item as a one-key map.
// Flow collections and bare scalars are left to parseFlowValue.

func parseSequenceItem(text string) *minimalYAMLValue {
	trimmed := strings.TrimSpace(text)
	// Quoted scalars are never key:value candidates: a compose port mapping
	// ("8080:8080") is a scalar, not a map (found via the A06 fixture).
	if strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[") ||
		strings.HasPrefix(trimmed, "\"") || strings.HasPrefix(trimmed, "'") {
		return &minimalYAMLValue{scalar: trimmed}
	}
	if key, rest, found := strings.Cut(trimmed, ":"); found && rest != "" {
		node := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
		node._map[strings.TrimSpace(key)] = parseFlowValue(rest)
		return node
	}
	return &minimalYAMLValue{scalar: trimmed}
}

// parseFlowValue parses a scalar, inline {…} map or [ … ] sequence.

func parseFlowValue(text string) *minimalYAMLValue {
	text = strings.TrimSpace(text)
	if strings.HasPrefix(text, "{") && strings.HasSuffix(text, "}") {
		node := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
		inner := strings.TrimSpace(text[1 : len(text)-1])
		if inner == "" {
			return node
		}
		for _, part := range splitFlow(inner) {
			key, rest, found := strings.Cut(part, ":")
			if !found {
				continue
			}
			node._map[strings.TrimSpace(key)] = parseFlowValue(rest)
		}
		return node
	}
	if strings.HasPrefix(text, "[") && strings.HasSuffix(text, "]") {
		node := &minimalYAMLValue{_seq: nil}
		inner := strings.TrimSpace(text[1 : len(text)-1])
		if inner == "" {
			return node
		}
		for _, part := range splitFlow(inner) {
			node._seq = append(node._seq, parseFlowValue(part))
		}
		return node
	}
	text = strings.Trim(text, `"'`)
	return &minimalYAMLValue{scalar: text}
}

// splitFlow splits inline flow content on top-level commas.

func splitFlow(text string) []string {
	var parts []string
	depth := 0
	current := strings.Builder{}
	for _, r := range text {
		switch r {
		case '{', '[':
			depth++
		case '}', ']':
			depth--
		case ',':
			if depth == 0 {
				parts = append(parts, strings.TrimSpace(current.String()))
				current.Reset()
				continue
			}
		}
		current.WriteRune(r)
	}
	if strings.TrimSpace(current.String()) != "" {
		parts = append(parts, strings.TrimSpace(current.String()))
	}
	return parts
}


// ParseYAMLMap parses the shallow YAML subset into a document with
// diagnostics; malformed input returns an error.
func ParseYAMLMap(text string) (*MinimalYAMLValue, []Diagnostic, error) {
	return parseYAMLMap(text)
}

// MinimalYAMLValue is the exported shallow YAML node.
type MinimalYAMLValue = minimalYAMLValue

// Scalar returns the node's scalar text ("" for collections).
func (v *minimalYAMLValue) Scalar() string {
	if v == nil {
		return ""
	}
	return v.scalar
}

// Str returns the scalar of a named key ("" when absent or non-scalar).
func (v *minimalYAMLValue) Str(key string) string { return v.str(key) }

// Child returns the named sub-node (nil when absent).
func (v *minimalYAMLValue) Child(key string) *minimalYAMLValue { return v.child(key) }

// MapKeys returns the mapping keys in sorted order.
func (v *minimalYAMLValue) MapKeys() []string {
	if v == nil || v._map == nil {
		return nil
	}
	keys := make([]string, 0, len(v._map))
	for key := range v._map {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// Range iterates a mapping's key/value pairs in sorted key order.
func (v *minimalYAMLValue) Range(fn func(key string, value *minimalYAMLValue)) {
	if v == nil || v._map == nil {
		return
	}
	keys := make([]string, 0, len(v._map))
	for key := range v._map {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		fn(key, v._map[key])
	}
}

// SeqItems returns the sequence items.
func (v *minimalYAMLValue) SeqItems() []*minimalYAMLValue {
	if v == nil || v._seq == nil {
		return nil
	}
	return v._seq
}

// IsMap reports whether the node is a mapping.
func (v *minimalYAMLValue) IsMap() bool { return v != nil && v._map != nil }

// IsSeq reports whether the node is a sequence.
func (v *minimalYAMLValue) IsSeq() bool { return v != nil && v._seq != nil }
