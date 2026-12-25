# 4. Organizing

![Groups inside groups, hiding, and tags](../demos/hierarchy-tags.gif)

## Groups

Select some geometry and right-click it › **Make group** (also **Edit › Make group**, and **Make group** in the
right panel). A group moves and hides as one, and nothing outside it sticks to it. Right-click always opens the menu on
what is under the pointer, selecting it first if nothing is selected; with the keyboard, **Shift+F10** (or the Menu key)
opens it for the current selection. Double-click a
group to open it and edit inside; Esc or a click outside closes it.

Groups can sit inside groups: a House holding a Main floor and an Upper floor.
In the **Outliner** (left panel), drag a row onto a group to put it inside, or
select several and right-click › **Make group**.

## Components

A component is a group that's reused: edit one, and every copy changes. Select
and right-click › **Make component…** (or press **G**). The selection can be faces, groups, other components or a mix:
a desk can be a component made of leg, frame and top components. Doors, windows, trees, cars and people
in the **Library** are components.

![A chess board: one square, made a component and copied](../demos/chess-board.gif)

Copies that line up: make one part a component, then copy it with **Move**
(hold Option/Ctrl at the click) and type `x3` for three more, the same step
apart. Build the part beside the model, not on it: a part drawn on another surface
joins that surface, and picking it then takes the whole board. The Learn lesson
**Copies that line up: a chess board** walks through it.

Double-click a component to open it. A component inside it (a leg in a desk) opens the same way, and an edit there
changes every copy of that leg. Inside an open component, click, Shift-click and box-select its parts to move, hide,
delete or explode them. **Esc** or a click outside steps out one level. Placing something from the **Library** while a
component is open puts it inside that component, except the component itself or anything that holds it.

- **Cuts an opening where placed**: doors and windows cut their hole in the wall
  you place them on.
- **Always faces the camera**: flat figures (people, trees) turn to face you.
- **Component Options**: components with attributes (sizes, formulas) can be
  changed from the right panel, like SketchUp's Dynamic Components.

### Replace selected and Make unique

To swap components, select the placements, right-click another one in the **Library** (one already in the model, a
saved part or a built-in) and choose **Replace selected**. The new part is lined up by its shape, according to
what you're swapping:

- A **door or window** stays against the wall and keeps its head height, so a window swapped for a door reaches down
  to the floor. It never goes below the foot of the wall: a door swapped in for a low window stands on the floor, with
  its head higher than the window's was.
- A part whose nearest container is a **component** keeps the middle of its top where it was, so a swapped table leg
  stays flush under the tabletop.
- A part **on its own in the model or in a group** (furniture, appliances, people) keeps the middle of its bottom where
  it was, so it stays on the floor.

For a plinth or a seat inside a component, choose **Replace selected, keep bottom** instead. It keeps the middle of
the bottom wherever the part is. It is the part's own bottom: on a part lying on its side, that is not its lowest
point.

This works wherever each part's own zero point is. Each placement keeps its turn and scale, group and tag. It keeps
a name you gave it, and of its Component Options only the material. Dimensions attached to it come loose. The old component stays in the model until you purge it.

Changing a part inside an open component changes it everywhere that component is used. To give one copy its own
parts, choose **Make unique** first. With several placements selected, Make unique gives them one new component to
share, one for each component among them; a component whose every copy is selected stays as it is.

## Tags

Tags are like layers. Select something and give it a tag in the Outliner, then
hide, show, solo or color everything with that tag. **Color by tag** paints the
model by tag so you can check what's where.

## Hiding

- The eye on an Outliner row hides that thing (and everything inside it).
- **Edit › Unhide all** (Ctrl/Cmd+Shift+H) shows everything you've hidden again.
- **View › Hidden geometry** (Shift+H) draws what's hidden as faint dashed lines, so you can see where it is
  before you unhide it. It's only a view: it doesn't change the model, and it starts off.
- The Eraser with **Shift** hides an edge instead of deleting it.
- **Hide rest of model**: while editing a group, show only what you're editing.

## The Warehouse

![The Warehouse: free models by category](images/warehouse.jpg)

The **Warehouse** is a shelf of free, ready-made models: columns and trim, doors and windows, cabinet boxes, street
furniture and more. They are CC0, so you can use them anywhere with no credit. Open it from **File › Warehouse…** or from
**Warehouse: free models…** at the top of the Library.

Pick a tab to narrow it down: **All**, **Architecture**, **Construction**, **Interior design**, **Landscape**,
**Transportation**, **Urban** or **Woodworking**, or type in **Search models**. Each card has a picture, the model's size
(width × depth × height), a few style tags and a small line saying what it is. **Insert** closes the Warehouse and asks you to
click in the model where it should go.

## Scale figures

New models start with a person at the origin (Document › Scale figure: a
person, the SketchCraft beaver, or nobody). Both are in the Library too. They
are flat cutouts that always face you, and renders turn them to the camera.

Next: [Files](05-files.md)
