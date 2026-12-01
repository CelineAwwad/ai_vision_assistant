from app.experimental_obstacles import confirmed, overlap


def test_requires_two_matching_observations():
    state = {}
    boxes = [([.4,.3,.7,.9], 'chair')]
    assert not confirmed(boxes,state,10)
    assert confirmed(boxes,state,12)
    assert not confirmed([],state,14)
    assert not confirmed(boxes,state,16)


def test_different_objects_and_stale_frames_do_not_confirm():
    state = {}
    assert not confirmed([([0,0,.2,.2],'chair')],state,10)
    assert not confirmed([([.5,.5,.8,.8],'chair')],state,12)
    assert not confirmed([([.5,.5,.8,.8],'person')],state,14)
    assert not confirmed([([.5,.5,.8,.8],'person')],state,21)


def test_sessions_do_not_share_tracks():
    boxes=[([.3,.3,.7,.8],'person')]
    a,b={},{}
    assert not confirmed(boxes,a,10)
    assert not confirmed(boxes,b,12)
    assert confirmed(boxes,a,12)
    assert overlap([0,0,1,1],[2,2,3,3]) == 0


def test_local_provider_runs_in_codex_mode_without_calling_remote(monkeypatch):
    import asyncio
    from app import hazards, experimental_obstacles
    state = {}
    monkeypatch.setenv('CODEX_VISION_TEST', '1')
    monkeypatch.setenv('OBSTACLE_PROVIDER', 'yolo_depth')
    def fake(image, received):
        assert received is state
        assert image == b'test'
        return {'warning_status':'checked','warnings':['obstacle']}
    monkeypatch.setattr(experimental_obstacles, 'inspect', fake)
    assert asyncio.run(hazards.inspect_hazards(b'test',state))['warnings'] == ['obstacle']
