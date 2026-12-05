import { describe, expect, it } from 'vitest';
import { parseProject } from '../../src/file';
import { homeExampleBoards } from '../../src/home-example-boards';

describe('демонстрационные доски', () => {
  it('проходят проверку формата проекта без потери объектов', () => {
    const projects = homeExampleBoards.map((example) => example.build());
    expect(new Set(projects.map((project) => project.id)).size).toBe(4);
    for (const project of projects) {
      const restored = parseProject(JSON.parse(JSON.stringify(project)));
      expect(restored?.pages[0].elements.map((element) => element.id)).toEqual(
        project.pages[0].elements.map((element) => element.id),
      );
    }
    const math = parseProject(projects[2]);
    const plane = math?.pages[0].elements.find((element) => element.type === 'coordinatePlane');
    expect(plane?.graphs).toHaveLength(2);
    expect(plane?.parameters?.['parabola:a']?.value).toBe(0.5);
    expect(plane?.significantPoints?.intersections).toBe(true);
    expect(projects[3].pages[0].comments?.[0].messages).toHaveLength(1);
  });
});
