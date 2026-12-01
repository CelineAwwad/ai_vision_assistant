import numpy as np
import pytest
from PIL import Image
from io import BytesIO

from app.pretrained_detectors import decode, filter_doors, letterbox


def test_door_output_coordinates_and_mask_coefficients():
    _, transform = letterbox(Image.new('RGB', (320, 160)))
    rows = np.zeros((1, 2, 38), dtype=np.float32)
    rows[0,0,:6] = [160,200,480,400,.9,1]
    result = decode(rows,{0:'doorway',1:'door'},transform,(320,160),end_to_end=True,threshold=.1)
    assert result[0]['label'] == 'door'
    assert result[0]['box'] == [80,20,240,120]


def test_sidewalk_decodes_metadata_classes_and_suppresses_duplicates():
    rows = np.array([[320,320,320],[320,320,320],[100,100,100],[100,100,100],[.9,.8,.1],[.1,.1,.95]],dtype=np.float32)[None]
    result = decode(rows,{0:'pole',1:'person'},(1,0,0),(640,640),end_to_end=False,threshold=.45)
    assert sorted(d['label'] for d in result) == ['person','pole']
    assert all(d['box']==[270,270,370,370] for d in result)


def item(label, score=.9, box=None):
    return {'label':label,'confidence':score,'box':box or [20,20,80,95]}


def test_mirror_reflection_is_not_a_closed_door_alert():
    assert filter_doors([item('door'),item('mirror',.11,box=[0,0,100,100])]) == []
    assert len(filter_doors([item('door'),item('mirror',.09)])) == 1


def test_open_closed_conflict_keeps_higher_confidence():
    assert [d['label'] for d in filter_doors([item('door',.7),item('doorway',.9)])] == ['doorway']
    assert [d['label'] for d in filter_doors([item('door',.9),item('doorway',.7)])] == ['door']


@pytest.mark.parametrize('kind,expected',[('door',['closed_door']),('doorway',[]),('window',[])])
def test_live_door_alert_requires_persistence(monkeypatch,kind,expected):
    from app import experimental_obstacles as obstacles, pretrained_detectors as detectors
    class Fake:
        def __init__(self, results): self.results=results
        def predict(self,image): return self.results
    monkeypatch.setenv('OBSTACLE_PROVIDER','pretrained_depth')
    monkeypatch.setattr(detectors,'detectors',lambda:(Fake([item(kind)]),Fake([])))
    def no_depth(): raise AssertionError('Door alerts should not depend on relative depth')
    monkeypatch.setattr(obstacles,'depth_models',no_depth)
    buffer=BytesIO();Image.new('RGB',(100,100)).save(buffer,format='JPEG')
    state={}
    assert obstacles.inspect(buffer.getvalue(),state)['warnings'] == []
    assert obstacles.inspect(buffer.getvalue(),state)['warnings'] == expected
    # A clear subsequent view clears the previous door track.
    monkeypatch.setattr(detectors,'detectors',lambda:(Fake([]),Fake([])))
    assert obstacles.inspect(buffer.getvalue(),state)['warnings'] == []


def test_detector_failure_reports_unavailable_and_clears_tracks(monkeypatch):
    from app import experimental_obstacles as obstacles, pretrained_detectors as detectors
    monkeypatch.setenv('OBSTACLE_PROVIDER','pretrained_depth')
    def fail(): raise FileNotFoundError('Missing model')
    monkeypatch.setattr(detectors,'detectors',fail)
    buffer=BytesIO();Image.new('RGB',(100,100)).save(buffer,format='JPEG')
    state={'doors':{'tracks':[item('door')]}}
    result=obstacles.inspect(buffer.getvalue(),state)
    assert result['warning_status']=='unavailable' and result['warnings']==[]
    assert state=={}


def test_exif_orientation_and_higher_door_are_preserved(monkeypatch):
    from app import experimental_obstacles as obstacles, pretrained_detectors as detectors
    class Doors:
        def predict(self, image):
            # Raw sensor pixels are landscape; EXIF says display them upright.
            assert image.size == (100, 200)
            return [item('door', .87, [38,44,71,100])]
    class Objects:
        def predict(self, image): return []
    monkeypatch.setenv('OBSTACLE_PROVIDER', 'pretrained_depth')
    monkeypatch.setattr(detectors, 'detectors', lambda: (Doors(), Objects()))
    buffer=BytesIO();exif=Image.Exif();exif[274]=6
    Image.new('RGB',(200,100)).save(buffer,format='JPEG',exif=exif)
    state={}
    assert obstacles.inspect(buffer.getvalue(),state)['warnings']==[]
    assert obstacles.inspect(buffer.getvalue(),state)['warnings']==['closed_door']


def test_above_foreground_objects_do_not_become_obstacle_alerts():
    from app.experimental_obstacles import foreground
    door=item('door', .9, [30,20,65,49])
    assert foreground([door], (100,100), door=True)
    assert not foreground([door], (100,100))


def test_doors_only_never_loads_sidewalk_or_depth(monkeypatch):
    from app import experimental_obstacles as obstacles, pretrained_detectors as detectors
    class Doors:
        def predict(self, image):
            return [item('door'),item('people', .9, [0,0,100,100])]
    def forbidden():
        raise AssertionError('Obstacle and depth models must stay unloaded')
    monkeypatch.setenv('OBSTACLE_PROVIDER', 'pretrained_doors')
    monkeypatch.setattr(detectors, 'get_door_detector', lambda: Doors())
    monkeypatch.setattr(detectors, 'detectors', forbidden)
    monkeypatch.setattr(obstacles, 'depth_models', forbidden)
    monkeypatch.setattr(obstacles, 'models', forbidden)
    buffer=BytesIO();Image.new('RGB',(100,100)).save(buffer,format='JPEG')
    state={}
    obstacles.inspect(buffer.getvalue(),state)
    result=obstacles.inspect(buffer.getvalue(),state)
    assert result['warning_provider']=='pretrained-doors'
    assert result['warnings']==['closed_door']
