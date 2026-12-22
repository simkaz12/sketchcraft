// The commands a 3D mouse key or radial menu may run through 3Dconnexion's driver (3DxWare). Each id is the menu
// action's own id; each label is SketchUp's English title for the same command, shown in the driver's settings.

export interface NavlibCommand {
  id: string;
  label: string;
}

const command = ([id, label]: [string, string]): NavlibCommand => ({ id, label });

export const NAVLIB_COMMANDS: readonly NavlibCommand[] = (
  [
    ["view.fit", "Zoom Extents"],
    ["view.top", "Top"],
    ["view.front", "Front"],
    ["view.right", "Right"],
    ["view.left", "Left"],
    ["view.back", "Back"],
    ["view.iso", "Iso"],
    ["view.prev", "Previous"],
    ["view.next", "Next"],
    ["view.parallel", "Parallel Projection"],
    ["view.perspective", "Perspective"],
    ["edit.undo", "Undo"],
    ["edit.redo", "Redo"],
    ["edit.delete", "Delete"],
    ["tool:select", "Select"],
    ["tool:line", "Line"],
    ["tool:freehand", "Freehand"],
    ["tool:arc", "2 Point Arc"],
    ["tool:arccenter", "Arc"],
    ["tool:arc3", "3 Point Arc"],
    ["tool:pie", "Pie"],
    ["tool:rect", "Rectangle"],
    ["tool:rrect", "Rotated Rectangle"],
    ["tool:circle", "Circle"],
    ["tool:polygon", "Polygon"],
    ["tool:push", "Push/Pull"],
    ["tool:offset", "Offset"],
    ["tool:followme", "Follow Me"],
    ["tool:move", "Move"],
    ["tool:rotate", "Rotate"],
    ["tool:scale", "Scale"],
    ["tool:tape", "Tape Measure"],
    ["tool:dimension", "Dimension"],
    ["tool:text", "Text"],
    ["tool:paint", "Paint Bucket"],
    ["tool:erase", "Eraser"],
    ["tool:section", "Section Plane"],
    ["tool:orbit", "Orbit"],
    ["tool:pan", "Pan"],
    ["tool:zoom", "Zoom"],
    ["tool:zoomwindow", "Zoom Window"],
    ["tool:position", "Position Camera"],
    ["tool:lookaround", "Look Around"],
    ["tool:walk", "Walk"],
  ] as [string, string][]
).map(command);
