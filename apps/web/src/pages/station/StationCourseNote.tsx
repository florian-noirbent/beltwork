import { Link } from 'react-router-dom'
import { useOwnCourseText } from '../map/useOwnCourseText'

/** While the station has a course. The map shows where it goes. */
export function StationCourseNote() {
  const course = useOwnCourseText()
  return course === null ? null : (
    <Link
      to="/map"
      className="pointer-events-auto rounded-full border border-sky-300/30 bg-slate-950/70 px-2.5 py-1 text-xs text-sky-100 no-underline backdrop-blur-md hover:border-sky-300/60"
    >
      {course}
    </Link>
  )
}
